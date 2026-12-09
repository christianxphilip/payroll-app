import AttendanceApproval from '../models/AttendanceApproval.js';
import PayRun from '../models/PayRun.js';
import PayRunEmployee from '../models/PayRunEmployee.js';
import PayrollAdjustment from '../models/PayrollAdjustment.js';
import TimesheetLog from '../models/TimesheetLog.js';
import { calculateActualDuration, lookupHoliday } from './calculationService.js';

const dateLabel = value => new Date(value).toISOString().slice(0, 10);

export const listLatePayrollApprovals = async (payRun) => {
  const entries = await PayRunEmployee.find({ payRunId: payRun._id }).lean();
  const employeeIds = entries.map(entry => entry.employeeId);
  if (!employeeIds.length) return [];

  const [requests, priorRuns, adjustments] = await Promise.all([
    AttendanceApproval.find({
      employeeId: { $in: employeeIds },
      status: 'Valid',
      date: { $lt: dateLabel(payRun.payrollPeriodStart), $ne: '' }
    }).sort({ date: -1 }).lean(),
    PayRun.find({ payrollPeriodEnd: { $lt: payRun.payrollPeriodStart } }).sort({ payrollPeriodEnd: -1 }).lean(),
    PayrollAdjustment.find({ employeeId: { $in: employeeIds }, status: { $ne: 'CANCELLED' } }).lean()
  ]);
  if (!requests.length || !priorRuns.length) return [];

  const [historicalEntries, logs] = await Promise.all([
    PayRunEmployee.find({ payRunId: { $in: priorRuns.map(run => run._id) }, employeeId: { $in: employeeIds } }).lean(),
    TimesheetLog.find({
      odooAttendanceId: { $in: requests.map(request => request.odooAttendanceId).filter(Boolean) },
      isSubmitted: true
    }).lean()
  ]);
  const historicalByRunAndEmployee = new Map(historicalEntries.map(entry => [
    `${entry.payRunId}:${entry.employeeId}`, entry
  ]));
  const entryByEmployee = new Map(entries.map(entry => [String(entry.employeeId), entry]));
  const logByAttendance = new Map(logs.map(log => [log.odooAttendanceId, log]));
  const candidates = [];

  for (const request of requests) {
    const entry = entryByEmployee.get(String(request.employeeId));
    const originalRun = priorRuns.find(run =>
      request.date >= dateLabel(run.payrollPeriodStart) &&
      request.date <= dateLabel(run.payrollPeriodEnd) &&
      historicalByRunAndEmployee.has(`${run._id}:${request.employeeId}`)
    );
    if (!originalRun) continue;

    const approvalDate = request.l2ApprovedAt || request.l1ApprovedAt;
    if (!approvalDate) continue;
    const isOvertime = request.requestType === 'OVERTIME';
    const type = isOvertime ? 'PRIOR_PERIOD_OT' : 'ATTENDANCE_CORRECTION';
    const approvalReference = `Attendance approval ${request._id}`;
    const linkedLog = logByAttendance.get(request.odooAttendanceId);
    const sourceLog = linkedLog && linkedLog.employeeName === entry.employeeName &&
      originalRun.timesheetIds?.some(id => String(id) === String(linkedLog.timesheetId)) ? linkedLog : null;
    const alreadyIncluded = adjustments.some(item =>
      String(item.employeeId) === String(request.employeeId) && item.type === type && (
        item.approvalReference === approvalReference ||
        (sourceLog && String(item.sourceTimeLogId) === String(sourceLog._id)) ||
        (!sourceLog && !item.sourceTimeLogId && dateLabel(item.originalWorkDate) === request.date)
      )
    );
    if (alreadyIncluded) continue;

    const originalIsOpen = originalRun.status === 'DRAFT';
    const finalizedAt = originalRun.metadata?.approvedAt || originalRun.metadata?.paidAt || originalRun.updatedAt;
    if (!originalIsOpen && (!finalizedAt || new Date(approvalDate) <= new Date(finalizedAt))) continue;

    const historical = historicalByRunAndEmployee.get(`${originalRun._id}:${request.employeeId}`);
    const alreadyCounted = historical.breakdown?.employmentType === 'FULL_TIME'
      ? Math.max(0, (sourceLog?.adjustedHoursWorked || 0) - 8)
      : 0;
    const overtimeHours = isOvertime ? Math.max(0, request.overtimeHours - alreadyCounted) : 0;
    if (isOvertime && overtimeHours <= 0) continue;

    const canReview = !originalIsOpen && (Boolean(sourceLog) || request.requestType === 'MISSING_LOG');
    const start = request.correctedCheckIn || request.checkIn;
    const end = request.correctedCheckOut || request.checkOut;
    const holiday = sourceLog || (canReview ? await lookupHoliday(request.date) : {});
    candidates.push({
      id: request._id,
      entryId: entry._id,
      employeeName: entry.employeeName,
      originalWorkDate: request.date,
      originalIsOpen,
      canReview,
      sourcePayRunId: originalRun._id,
      type,
      correctionType: isOvertime ? 'LATE_OT_APPROVAL' : request.requestType === 'MISSING_LOG' ? 'MISSING_LOG' : 'INCORRECT_TIME',
      sourceTimesheetId: sourceLog?.timesheetId,
      sourceTimeLogId: sourceLog?._id,
      correctedTimeIn: start,
      correctedTimeOut: end,
      breakMinutes: calculateActualDuration(start, end) >= 7.5 ? 60 : 0,
      overtimeHours,
      holidayType: holiday.isHoliday ? String(holiday.holidayType || 'NONE').toUpperCase() : 'NONE',
      approvedBy: request.l2ApprovedBy || request.l1ApprovedBy || '',
      approvedAt: dateLabel(approvalDate),
      approvalReference,
      reason: request.reason
    });
  }
  return candidates;
};
