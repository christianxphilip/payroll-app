import AttendanceApproval from '../models/AttendanceApproval.js';

export const getApprovedOvertimeByAttendance = async (logs) => {
  const attendanceIds = [...new Set(logs.map(log => log.odooAttendanceId).filter(Boolean))];
  if (!attendanceIds.length) return new Map();

  const requests = await AttendanceApproval.find({
    odooAttendanceId: { $in: attendanceIds },
    requestType: 'OVERTIME',
    status: 'Valid'
  }).select('employeeId odooAttendanceId overtimeHours').lean();

  return new Map(requests.map(request => [request.odooAttendanceId, request]));
};

export const getPayableOvertime = (log, employee, approvedOvertime, alreadyCounted = false) => {
  const adjustedHours = log.adjustedHoursWorked || 0;
  const excessHours = Math.max(0, adjustedHours - 8);
  const existingOvertime = employee.employmentType === 'FULL_TIME' ? excessHours : 0;
  const request = alreadyCounted ? undefined : approvedOvertime.get(log.odooAttendanceId);
  const filedHours = request && String(request.employeeId) === String(employee._id)
    ? request.overtimeHours || 0
    : 0;

  return {
    filedHours,
    overtimeHours: Math.max(existingOvertime, filedHours),
    additionalHours: Math.max(0, filedHours - excessHours)
  };
};

export const getTimesheetOvertimeTotals = (logs, employee, approvedOvertime) => {
  const overtime = {
    regularOvertimeHours: 0,
    overtimeRegularHolidayHours: 0,
    overtimeSpecialHolidayHours: 0
  };
  const additional = { total: 0, regularHoliday: 0, specialHoliday: 0, filed: 0 };
  const countedAttendanceIds = new Set();

  for (const log of logs) {
    const alreadyCounted = countedAttendanceIds.has(log.odooAttendanceId);
    if (log.odooAttendanceId) countedAttendanceIds.add(log.odooAttendanceId);
    const { overtimeHours, additionalHours, filedHours } = getPayableOvertime(log, employee, approvedOvertime, alreadyCounted);
    additional.filed += filedHours;
    additional.total += additionalHours;
    if (log.isHoliday && log.holidayType === 'Regular') {
      overtime.overtimeRegularHolidayHours += overtimeHours;
      additional.regularHoliday += additionalHours;
    } else if (log.isHoliday && log.holidayType === 'Special') {
      overtime.overtimeSpecialHolidayHours += overtimeHours;
      additional.specialHoliday += additionalHours;
    } else {
      overtime.regularOvertimeHours += overtimeHours;
    }
  }

  return { ...overtime, additional };
};
