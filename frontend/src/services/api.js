import axios from 'axios';

const getBaseUrl = () => {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return 'https://espro-payroll-backend.onrender.com/api';
  }
  return 'http://localhost:9001/api';
};

const API_BASE_URL = getBaseUrl();
export const clockBase = import.meta.env.VITE_CLOCK_API_URL ||
  (import.meta.env.PROD && API_BASE_URL === 'https://espro-payroll-backend.onrender.com/api'
    ? 'https://espro-clock.esprocoffee.workers.dev/api' : '');

// Create axios instance
const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add auth token to requests
api.interceptors.request.use((config) => {
  if (clockBase && !config.useOrigin && ['/auth/login', '/auth/verify', '/employee-portal/clock', '/clock-network'].includes(config.url)) {
    config.baseURL = clockBase;
  }
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle response errors
api.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const config = error.config;
    // Retry authentication only on transport/server failure. Never replay punches.
    if (clockBase && config?.baseURL === clockBase && !config.useOrigin &&
        ['/auth/login', '/auth/verify'].includes(config.url) &&
        (!error.response || error.response.status >= 500)) {
      return api.request({ ...config, baseURL: API_BASE_URL, useOrigin: true });
    }
    if (error.response?.status === 401 && config?.url !== '/auth/login') {
      localStorage.removeItem('token');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

// Auth API
export const authAPI = {
  login: (credentials) => api.post('/auth/login', typeof credentials === 'string' ? { password: credentials } : credentials),
  verify: () => api.post('/auth/verify'),
  validateResetToken: (token) => api.get(`/auth/reset-password/${encodeURIComponent(token)}`),
  resetPassword: (token, password) => api.post(`/auth/reset-password/${encodeURIComponent(token)}`, { password }),
};

// Employee API
export const employeeAPI = {
  getAll: (search = '') => api.get('/employees', { params: { search } }),
  getSelectable: () => api.get('/employees', { params: { excludeResigned: true } }),
  create: (data) => api.post('/employees', data),
  update: (name, data) => api.put(`/employees/${encodeURIComponent(name)}`, data),
  delete: (name) => api.delete(`/employees/${encodeURIComponent(name)}`),
  generatePasswordResetLink: (id) => api.post(`/employees/${id}/password-reset-link`),
  getAdjustments: (employeeId) =>
    api.get(`/employees/${employeeId}/adjustments`),
  createAdjustment: (employeeId, data) =>
    api.post(`/employees/${employeeId}/adjustments`, data),
  updateAdjustment: (id, data) =>
    api.put(`/adjustments/${id}`, data),
  deleteAdjustment: (id, payRunId) =>
    api.delete(`/adjustments/${id}`, { params: payRunId ? { payRunId } : {} })
};

// Holiday API
export const holidayAPI = {
  getAll: (filters = {}) => api.get('/holidays', { params: filters }),
  create: (data) => api.post('/holidays', data),
  bulkCreate: (holidays) => api.post('/holidays/bulk', { holidays }),
  bulkCreateFromExternal: (year) => api.post('/holidays/fetch-external', { year }),
  update: (id, data) => api.put(`/holidays/${id}`, data),
  delete: (id) => api.delete(`/holidays/${id}`),
};

// Schedule API
export const scheduleAPI = {
  getAll: (filters = {}) => api.get('/schedules', { params: filters }),
  create: (data) => api.post('/schedules', data),
  bulkCreate: (schedules) => api.post('/schedules/bulk', { schedules }),
  uploadCSV: (formData) => api.post('/schedules/upload-csv', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  update: (id, data) => api.put(`/schedules/${id}`, data),
  delete: (id) => api.delete(`/schedules/${id}`),
  deleteRange: (data) => api.delete('/schedules/range/delete', { data }),
  getEstimatedSalary: (startDate, endDate) => api.get('/schedules/estimated-salary', { params: { startDate, endDate } }),
  exportICal: async (startDate, endDate, employeeName = '') => {
    const params = { startDate, endDate };
    if (employeeName) params.employeeName = employeeName;

    const response = await api.get('/schedules/export-ical', {
      params,
      responseType: 'blob'
    });

    const blob = new Blob([response], { type: 'text/calendar;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `espro-schedules-${startDate}-to-${endDate}.ics`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  },
  syncGoogleCalendar: (startDate, endDate, employeeName = '') => api.post('/schedules/sync-google-calendar', { startDate, endDate, employeeName }),
  clearGoogleCalendar: (startDate, endDate, employeeName = '') => api.post('/schedules/clear-google-calendar', { startDate, endDate, employeeName }),
};

// Assignment API
export const assignmentAPI = {
  getAll: (filters = {}) => api.get('/assignments', { params: filters }),
  getById: (id) => api.get(`/assignments/${id}`),
  create: (data) => api.post('/assignments', data),
  update: (id, data) => api.put(`/assignments/${id}`, data),
  delete: (id) => api.delete(`/assignments/${id}`),
};

// Operating Hours API
export const operatingHoursAPI = {
  getAll: (filters = {}) => api.get('/operating-hours', { params: filters }),
  create: (data) => api.post('/operating-hours', data),
  delete: (date) => api.delete(`/operating-hours/${date}`),
  bulkCreate: (hours) => api.post('/operating-hours/bulk', { hours }),
};

// Timesheet Entry API (parent level)
export const timesheetEntryAPI = {
  getAll: (filters = {}) => api.get('/timesheet-entries', { params: filters }),
  getById: (id) => api.get(`/timesheet-entries/${id}`),
  create: (data) => api.post('/timesheet-entries', data),
  fetchOdoo: (id) => api.post(`/timesheet-entries/${id}/fetch-odoo`),
  update: (id, data) => api.put(`/timesheet-entries/${id}`, data),
  delete: (id, force = false) => api.delete(`/timesheet-entries/${id}`, { params: { force } }),
  submit: (id) => api.post(`/timesheet-entries/${id}/submit`),
  revert: (id) => api.post(`/timesheet-entries/${id}/revert`),
  exportLogs: async (id) => {
    // Special handling for file download with proper authentication
    const token = localStorage.getItem('token');
    const response = await fetch(`${api.defaults.baseURL}/timesheet-entries/${id}/export`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`
      }
    });

    if (!response.ok) {
      throw new Error('Failed to export logs');
    }

    // Get filename from Content-Disposition header or use default
    const contentDisposition = response.headers.get('Content-Disposition');
    let filename = 'timelogs.csv';
    if (contentDisposition) {
      const match = contentDisposition.match(/filename="?(.+)"?/);
      if (match) filename = match[1];
    }

    // Download the file
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  },
};

export const payRunAPI = {
  create: (data) => api.post('/pay-runs', data),
  getAll: (params) => api.get('/pay-runs', { params }),
  getById: (id) => api.get(`/pay-runs/${id}`),
  getPayslip: (payRunId, entryId) =>
    api.get(`/pay-runs/${payRunId}/payslips/${entryId}`),
  updateStatus: (id, status) => api.patch(`/pay-runs/${id}/status`, { status }),
  emailAllPayslips: (id) => api.post(`/pay-runs/${id}/email-payslips`),
  emailPayslipForEmployee: (id, entryId) =>
    api.post(`/pay-runs/${id}/email-payslips/${entryId}`),
  delete: (id) => api.delete(`/pay-runs/${id}`),
  recalculate: (id) => api.post(`/pay-runs/${id}/recalculate`),
  updateEmployee: (employeeEntryId, data) =>
    api.patch(`/pay-runs/employees/${employeeEntryId}`, data),
  getFinancialReport: (filters) => api.get('/pay-runs/financial-report', { params: filters }),
};

export const thirteenthMonthAPI = {
  getAll: () => api.get('/13th-month-runs'),
  getById: (id) => api.get(`/13th-month-runs/${id}`),
  getDraftPayRuns: () => api.get('/13th-month-runs/draft-pay-runs'),
  create: (data) => api.post('/13th-month-runs', data),
  recalculate: (id) => api.post(`/13th-month-runs/${id}/recalculate`),
  finalAudit: (id) => api.post(`/13th-month-runs/${id}/final-audit`),
  updateEmployee: (id, entryId, data) => api.patch(`/13th-month-runs/${id}/employees/${entryId}`, data),
  updateStatus: (id, status) => api.patch(`/13th-month-runs/${id}/status`, { status }),
  getPayslip: (id, entryId) => api.get(`/13th-month-runs/${id}/payslips/${entryId}`),
  delete: (id) => api.delete(`/13th-month-runs/${id}`)
};

export const payrollAdjustmentAPI = {
  getLateApprovals: (payRunId) =>
    api.get(`/payroll-adjustments/pay-runs/${payRunId}/late-approvals`),
  getForEmployee: (payRunId, entryId) =>
    api.get(`/payroll-adjustments/pay-runs/${payRunId}/employees/${entryId}`),
  getSources: (payRunId, entryId) =>
    api.get(`/payroll-adjustments/pay-runs/${payRunId}/employees/${entryId}/sources`),
  create: (payRunId, entryId, data) =>
    api.post(`/payroll-adjustments/pay-runs/${payRunId}/employees/${entryId}`, data),
  remove: (id) => api.delete(`/payroll-adjustments/${id}`),
};

// Timesheet API (time logs - child level)
export const timesheetAPI = {
  getAll: (filters = {}) => api.get('/timesheets', { params: filters }),
  create: (data) => api.post('/timesheets', data),
  uploadCSV: (formData) => api.post('/timesheets/upload-csv', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  update: (id, data) => api.put(`/timesheets/${id}`, data),
  delete: (id) => api.delete(`/timesheets/${id}`),
  batchAdjust: (timesheetIds, action) => api.post('/timesheets/batch-adjust', { timesheetIds, action }),
  submit: (timesheetIds) => api.post('/timesheets/submit', { timesheetIds }),
  getReport: (filters = {}) => api.get('/timesheets/report', { params: filters }),
};

// Settings API
export const settingsAPI = {
  get: () => api.get('/settings'),
  update: (data) => api.put('/settings', data),
};

// Shift API
export const shiftAPI = {
  getAll: () => api.get('/shifts'),
  create: (data) => api.post('/shifts', data),
  update: (id, data) => api.put(`/shifts/${id}`, data),
  delete: (id) => api.delete(`/shifts/${id}`),
};

// Availability API
export const availabilityAPI = {
  getAll: (filters = {}) => api.get('/availability', { params: filters }),
  create: (data) => api.post('/availability', data),
  update: (id, data) => api.put(`/availability/${id}`, data),
  delete: (id) => api.delete(`/availability/${id}`),
};

// Shift Allocation API
export const shiftAllocationAPI = {
  getAll: () => api.get('/shift-allocations'),
  upsert: (allocations) => api.post('/shift-allocations', { allocations }),
};

// Employee Portal API (Self-service payslips for employees)
export const employeePortalAPI = {
  getPayslips: () => api.get('/employee-portal/payslips'),
  getPayslipDetail: (payRunId) => api.get(`/employee-portal/payslips/${payRunId}`),
  getAttendance: (startDate, endDate, employeeId) => api.get('/employee-portal/attendance', { params: { startDate, endDate, employeeId } }),
  getAttendanceRequestLock: () => api.get('/employee-portal/attendance/request-lock'),
  updateAttendanceRequestLock: (lockedThrough, scheduledAt) => api.put('/employee-portal/attendance/request-lock', { lockedThrough, scheduledAt }),
  updateAttendanceRequestLockAutomation: (automatic) => api.put('/employee-portal/attendance/request-lock/automation', automatic),
  getApproverStatus: () => api.get('/employee-portal/approver-status'),
  requestMissingLog: (data) => api.post('/employee-portal/attendance/missing-log', data),
  requestOvertime: (data) => api.post('/employee-portal/attendance/overtime', data),
  requestApproval: (data) => api.post('/employee-portal/attendance/request-approval', data),
  getPendingApprovals: () => api.get('/employee-portal/attendance/pending-approvals'),
  getAllApprovals: (params = {}) => api.get('/employee-portal/attendance/all-approvals', { params }),
  takeApprovalAction: (data) => api.post('/employee-portal/attendance/action', data),
  overrideApproval: (data) => api.post('/employee-portal/attendance/override', data),
};

export default api;
