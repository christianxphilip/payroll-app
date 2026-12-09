import AttendanceApproval from '../models/AttendanceApproval.js';
import PayRun from '../models/PayRun.js';
import PayRunEmployee from '../models/PayRunEmployee.js';
import PayrollAdjustment from '../models/PayrollAdjustment.js';
import TimesheetLog from '../models/TimesheetLog.js';
import { calculateAdditionalAttendanceHours } from './payrollAdjustmentService.js';
import { calculateActualDuration, lookupHoliday } from './calculationService.js';

const dateLabel = value => new Date(value).toISOString().slice(0, 10);
const sameMinute = (a, b) => Boolean(a && b) && Math.abs(new Date(a) - new Date(b)) < 60_000;

const matchesPaidHours = async (payRun, employee, historicalEntry) => {
  if (payRun?.status !== 'PAID' || !historicalEntry || !payRun.timesheetIds?.length) return false;
  const logs = await TimesheetLog.find({
    timesheetId: { $in: payRun.timesheetIds },
    employeeName: employee.employeeName,
    date: { $gte: payRun.payrollPeriodStart, $lte: payRun.payrollPeriodEnd },
    isSubmitted: true
  }).select('adjustedHoursWorked ndHours').lean();
  const hours = logs.reduce((total, log) => total + (log.adjustedHoursWorked || 0), 0);
  const nightHours = logs.reduce((total, log) => total + (log.ndHours || 0), 0);
  const paidBaseHours = historicalEntry.totalHoursWorked - (historicalEntry.approvedOvertimeAdditionalHours?.total || 0);
  return logs.length > 0 && Math.abs(hours - paidBaseHours) < 0.005 &&
    Math.abs(nightHours - (historicalEntry.nightDiffHours || 0)) < 0.005;
};

export const listLatePayrollApprovals = async (payRun) => {
  const entries = await PayRunEmployee.find({ payRunId: payRun._id }).lean();
  const employeeIds = entries.map(entry => entry.employeeId);
  if (!employeeIds.length) return [];

  const requests = await AttendanceApproval.find({
    employeeId: { $in: employeeIds },
    status: 'Valid',
    date: { $lt: dateLabel(payRun.payrollPeriodStart), $ne: '' }
  }).sort({ date: -1 }).lean();
  const candidates = await classifyApprovedPayrollRequests(entries, requests, payRun.payrollPeriodStart);
  return candidates.filter(request => request.originalIsOpen
    ? request.creditStatus === 'NOT_CREDITED'
    : ['NOT_CREDITED', 'NO_ADDITIONAL_HOURS'].includes(request.creditStatus));
};

export const getAttendanceCreditStatuses = async (approvals) => {
  const requests = approvals.filter(approval => approval.status === 'Valid' && approval.date && approval.employeeId)
    .map(approval => ({ ...approval, employeeId: approval.employeeId._id || approval.employeeId }));
  const entries = requests.map(request => ({ employeeId: request.employeeId, employeeName: request.employeeName }));
  const results = await classifyApprovedPayrollRequests(entries, requests);
  return new Map(results.map(({ id, creditStatus, creditPayRunId }) => [String(id), { creditStatus, creditPayRunId }]));
};

const classifyApprovedPayrollRequests = async (entries, requests, beforeDate) => {
  if (!requests.length) return [];
  const employeeIds = [...new Set(entries.map(entry => String(entry.employeeId)))];
  const dates = [...new Set(requests.map(request => request.date))].sort();
  const [priorRuns, adjustments] = await Promise.all([
    PayRun.find({
      payrollPeriodStart: { $lte: new Date(dates.at(-1)) },
      payrollPeriodEnd: { $gte: new Date(dates[0]), ...(beforeDate ? { $lt: beforeDate } : {}) }
    }).sort({ payrollPeriodEnd: -1 }).lean(),
    PayrollAdjustment.find({ employeeId: { $in: employeeIds }, status: { $ne: 'CANCELLED' } }).lean()
  ]);

  const [historicalEntries, logs] = await Promise.all([
    PayRunEmployee.find({ payRunId: { $in: priorRuns.map(run => run._id) }, employeeId: { $in: employeeIds } }).lean(),
    TimesheetLog.find({
      isSubmitted: true,
      $or: [
        { odooAttendanceId: { $in: requests.map(request => request.odooAttendanceId).filter(Boolean) } },
        {
          timesheetId: { $in: priorRuns.flatMap(run => run.timesheetIds || []) },
          employeeName: { $in: entries.map(entry => entry.employeeName) },
          date: { $in: [...new Set(requests.map(request => request.date))].map(date => new Date(date)) }
        }
      ]
    }).lean()
  ]);
  const historicalByRunAndEmployee = new Map(historicalEntries.map(entry => [
    `${entry.payRunId}:${entry.employeeId}`, entry
  ]));
  const entryByEmployee = new Map(entries.map(entry => [String(entry.employeeId), entry]));
  const logByAttendance = new Map(logs.filter(log => log.odooAttendanceId).map(log => [log.odooAttendanceId, log]));
  const logsByWorkDate = new Map();
  for (const log of logs) {
    if (!log.date) continue;
    const key = `${log.employeeName}:${dateLabel(log.date)}`;
    const matches = logsByWorkDate.get(key) || [];
    matches.push(log);
    logsByWorkDate.set(key, matches);
  }
  const candidates = [];
  const paidHoursMatches = new Map();

  for (const request of requests) {
    const entry = entryByEmployee.get(String(request.employeeId));
    const directLog = logByAttendance.get(request.odooAttendanceId);
    const sameDay = logsByWorkDate.get(`${entry.employeeName}:${request.date}`) || [];
    const matchingPunches = sameDay.filter(log =>
      sameMinute(log.timeIn, request.correctedCheckIn || request.checkIn) &&
      sameMinute(log.timeOut, request.correctedCheckOut || request.checkOut)
    );
    const linkedLog = directLog || (matchingPunches.length === 1 ? matchingPunches[0] : null);
    const coveringRuns = priorRuns.filter(run =>
      request.date >= dateLabel(run.payrollPeriodStart) && request.date <= dateLabel(run.payrollPeriodEnd)
    );
    const belongsToRun = run => linkedLog && linkedLog.employeeName === entry.employeeName &&
      run.timesheetIds?.some(id => String(id) === String(linkedLog.timesheetId));
    const originalRun = coveringRuns.find(belongsToRun) || coveringRuns.find(run =>
      historicalByRunAndEmployee.has(`${run._id}:${request.employeeId}`)
    ) || coveringRuns[0];

    const approvalDate = request.l2ApprovedAt || request.l1ApprovedAt || request.updatedAt;
    const isOvertime = request.requestType === 'OVERTIME';
    const type = isOvertime ? 'PRIOR_PERIOD_OT' : 'ATTENDANCE_CORRECTION';
    const approvalReference = `Attendance approval ${request._id}`;
    const sourceLog = originalRun && belongsToRun(originalRun) ? linkedLog : null;
    const existingCredit = adjustments.find(item =>
      String(item.employeeId) === String(request.employeeId) && item.type === type && (
        item.approvalReference === approvalReference ||
        (sourceLog && String(item.sourceTimeLogId) === String(sourceLog._id)) ||
        (!sourceLog && !item.sourceTimeLogId && item.originalWorkDate &&
          !item.approvalReference?.startsWith('Attendance approval ') && dateLabel(item.originalWorkDate) === request.date)
      )
    );

    const originalIsOpen = originalRun?.status === 'DRAFT';
    const historical = historicalByRunAndEmployee.get(`${originalRun?._id}:${request.employeeId}`);
    const alreadyCounted = (historical?.breakdown?.employmentType || entry.breakdown?.employmentType) === 'FULL_TIME'
      ? Math.max(0, (sourceLog?.adjustedHoursWorked || 0) - 8)
      : 0;
    const overtimeHours = isOvertime ? Math.max(0, (request.overtimeHours || 0) - alreadyCounted) : 0;
    const coveredByOriginalPay = isOvertime && overtimeHours <= 0 &&
      alreadyCounted > 0 && historical && !originalIsOpen;
    let creditStatus = 'NOT_CREDITED';
    let creditPayRunId = existingCredit?.includedPayRunId;
    if (request.payrollExcludedReason) creditStatus = 'EXCLUDED_TEST';
    else if (existingCredit?.status === 'REVIEWED_NO_PAY') creditStatus = 'REVIEWED_NO_PAY';
    else if (existingCredit?.status === 'PAID') creditStatus = 'CREDITED';
    else if (existingCredit?.includedPayRunId) creditStatus = 'INCLUDED';
    else if (existingCredit) creditStatus = 'QUEUED';
    else if (coveredByOriginalPay) {
      creditStatus = originalRun.status === 'PAID' ? 'CREDITED' : 'ORIGINAL_PAY';
      creditPayRunId = originalRun._id;
    }

    const start = request.correctedCheckIn || request.checkIn;
    const end = request.correctedCheckOut || request.checkOut;
    const breakMinutes = calculateActualDuration(start, end) >= 7.5 ? 60 : 0;
    if (creditStatus === 'NOT_CREDITED' && !originalIsOpen && !isOvertime && sourceLog && start && end) {
      const additional = calculateAdditionalAttendanceHours({ timeIn: start, timeOut: end, breakMinutes, sourceLog });
      const punchesAlreadyApplied = new Date(start).getTime() === sourceLog.timeIn?.getTime() &&
        new Date(end).getTime() === sourceLog.timeOut?.getTime();
      const hasNoAdditionalHours = Object.values(additional).every(hours => hours < 0.005);
      if (punchesAlreadyApplied || hasNoAdditionalHours) {
        const key = `${originalRun._id}:${request.employeeId}`;
        if (!paidHoursMatches.has(key)) {
          paidHoursMatches.set(key, await matchesPaidHours(originalRun, entry, historical));
        }
        if (paidHoursMatches.get(key)) {
          creditStatus = 'CREDITED';
          creditPayRunId = originalRun._id;
        } else if (hasNoAdditionalHours) {
          creditStatus = 'NO_ADDITIONAL_HOURS';
        }
      }
    }
    const canReview = ['NOT_CREDITED', 'NO_ADDITIONAL_HOURS'].includes(creditStatus) && !originalIsOpen &&
      (isOvertime ? overtimeHours > 0 : Boolean(start && end));
    const holiday = sourceLog || (canReview ? await lookupHoliday(request.date) : {});
    candidates.push({
      id: request._id,
      entryId: entry._id,
      employeeName: entry.employeeName,
      originalWorkDate: request.date,
      originalIsOpen,
      creditStatus,
      creditPayRunId: request.payrollExcludedReason ? undefined : creditPayRunId,
      canReview,
      sourcePayRunId: historical ? originalRun?._id : undefined,
      originalPayRunId: originalRun?._id,
      needsPriorPayVerification: !sourceLog || isOvertime,
      type,
      correctionType: isOvertime ? 'LATE_OT_APPROVAL' : request.requestType === 'MISSING_LOG' ? 'MISSING_LOG' : 'INCORRECT_TIME',
      sourceTimesheetId: sourceLog?.timesheetId,
      sourceTimeLogId: sourceLog?._id,
      correctedTimeIn: start,
      correctedTimeOut: end,
      breakMinutes,
      overtimeHours,
      holidayType: holiday.isHoliday ? String(holiday.holidayType || 'NONE').toUpperCase() : 'NONE',
      approvedBy: request.l2ApprovedBy || request.l1ApprovedBy || '',
      approvedAt: approvalDate ? dateLabel(approvalDate) : '',
      approvalReference,
      reason: request.reason
    });
  }
  return candidates;
};
