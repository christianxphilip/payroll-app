import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { employeePortalAPI } from '../services/api';
import Modal from '../components/Modal';

const localDate = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const odooDate = (value) => value ? new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`) : null;

const toDateTimeLocalValue = (dateObj) => {
  if (!dateObj) return '';
  const d = new Date(dateObj);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const weekday = new Intl.DateTimeFormat('en-PH', { weekday: 'short', timeZone: 'UTC' });
const gridDate = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' });
const punchTime = new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' });

const getTimeLogDays = (range, records) => {
  const byDate = new Map();
  for (const record of records) {
    const punches = byDate.get(record.workDate) || [];
    punches.push(record);
    byDate.set(record.workDate, punches);
  }

  const days = [];
  const end = new Date(`${range.endDate}T00:00:00Z`);
  for (let date = new Date(`${range.startDate}T00:00:00Z`); date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
    const key = date.toISOString().slice(0, 10);
    const punches = byDate.get(key) || [];
    days.push({ key, date: new Date(date), punches: punches.sort((a, b) => odooDate(a.checkIn) - odooDate(b.checkIn)) });
  }
  return days;
};

const punchInputValue = (value) => value
  ? new Date(new Date(value).getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16)
  : '';

const overtimeStatus = {
  Valid: 'Approved',
  Invalid: 'Rejected',
  'For L1 Approval': 'For L1 Approval',
  'For L2 Approval': 'For L2 Approval'
};

const EmployeeTimesheetPage = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, logout } = useAuth();
  const [activeTab, setActiveTab] = useState(searchParams.get('tab') === 'approvals' ? 'approvals' : 'timesheet');
  const [page, setPage] = useState(0);
  const [range, setRange] = useState({ startDate: '', endDate: '' });
  const [records, setRecords] = useState([]);
  const [missingLogRequests, setMissingLogRequests] = useState([]);
  const [employee, setEmployee] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState({ type: '', text: '' });
  const [requestLock, setRequestLock] = useState({ lockedThrough: null, scheduledLockedThrough: null, scheduledAt: null, automatic: null, updatedAt: null, updatedBy: '' });

  // Approvals state
  const [isApprover, setIsApprover] = useState(() => {
    const cached = sessionStorage.getItem('employee-is-approver');
    return cached === null ? null : cached === 'true';
  });
  const [pendingReviewsCount, setPendingReviewsCount] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState([]);
  const [loadingApprovals, setLoadingApprovals] = useState(false);

  // Correction request modal
  const [requestModal, setRequestModal] = useState({
    isOpen: false,
    record: null,
    correctedCheckIn: '',
    correctedCheckOut: '',
    reason: '',
    submitting: false
  });

  const [overtimeModal, setOvertimeModal] = useState(null);

  // Action / Reject modal
  const [actionModal, setActionModal] = useState({
    isOpen: false,
    approval: null,
    action: 'APPROVE', // 'APPROVE' | 'REJECT'
    notes: '',
    submitting: false
  });

  const showToast = (type, text) => {
    setMessage({ type, text });
    setTimeout(() => setMessage({ type: '', text: '' }), 4000);
  };

  const cutoffFor = (date) => {
    const year = date.getFullYear();
    const month = date.getMonth();
    return date.getDate() <= 15
      ? { startDate: localDate(new Date(year, month, 1)), endDate: localDate(new Date(year, month, 15)) }
      : { startDate: localDate(new Date(year, month, 16)), endDate: localDate(new Date(year, month + 1, 0)) };
  };

  const getPageRange = (pageNumber) => {
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
    let cutoff = cutoffFor(new Date(`${today}T00:00:00`));
    for (let index = 0; index < pageNumber; index += 1) {
      const previousDay = new Date(`${cutoff.startDate}T00:00:00`);
      previousDay.setDate(previousDay.getDate() - 1);
      cutoff = cutoffFor(previousDay);
    }
    return cutoff;
  };

  const loadAttendance = async (requestedRange) => {
    try {
      setLoading(true);
      setError('');
      const response = await employeePortalAPI.getAttendance(requestedRange.startDate, requestedRange.endDate);
      setRecords(response.data || []);
      setMissingLogRequests(response.missingLogRequests || []);
      setEmployee(response.employee || null);
      setRequestLock(response.requestLock || { lockedThrough: null, scheduledLockedThrough: null, scheduledAt: null, updatedAt: null, updatedBy: '' });
      const approver = Boolean(response.isApprover || response.employee?.isApprover);
      setIsApprover(approver);
      sessionStorage.setItem('employee-is-approver', String(approver));
      setPendingReviewsCount(response.pendingReviewsCount || 0);
    } catch (err) {
      setRecords([]);
      setError(err.response?.data?.error || 'Failed to load attendance.');
    } finally {
      setLoading(false);
    }
  };

  const loadApproverStatus = async () => {
    try {
      const response = await employeePortalAPI.getApproverStatus();
      const approver = Boolean(response.isApprover);
      setIsApprover(approver);
      setPendingReviewsCount(response.pendingCount || 0);
      sessionStorage.setItem('employee-is-approver', String(approver));
    } catch (err) {
      console.error('Failed to load approver status:', err);
      // Keep a previously known status. If this is the first check, the
      // tentative tab remains visible and can retry through the approvals API.
    }
  };

  const loadPendingApprovals = async () => {
    try {
      setLoadingApprovals(true);
      const res = await employeePortalAPI.getPendingApprovals();
      setPendingApprovals(res.data || []);
      setPendingReviewsCount((res.data || []).length);
    } catch (err) {
      console.error('Failed to load pending approvals:', err);
    } finally {
      setLoadingApprovals(false);
    }
  };

  useEffect(() => {
    loadApproverStatus();
  }, []);

  useEffect(() => {
    const requestedRange = getPageRange(page);
    setRange(requestedRange);
    loadAttendance(requestedRange);
  }, [page]);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'approvals' && activeTab !== 'approvals') {
      setActiveTab('approvals');
    } else if (!tabParam && activeTab === 'approvals') {
      setActiveTab('timesheet');
    }
  }, [searchParams]);

  useEffect(() => {
    if (activeTab === 'approvals') {
      loadPendingApprovals();
    }
  }, [activeTab]);

  const formatDateTime = (value) => {
    const date = odooDate(value);
    return date
      ? date.toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
      : 'Missing';
  };

  const openRequestModal = (record, focusField) => {
    const inDate = odooDate(record.checkIn);
    const outDate = odooDate(record.checkOut);
    setRequestModal({
      isOpen: true,
      record,
      focusField,
      correctedCheckIn: inDate ? toDateTimeLocalValue(inDate) : '',
      correctedCheckOut: outDate ? toDateTimeLocalValue(outDate) : '',
      reason: '',
      submitting: false
    });
  };

  const openMissingLogModal = (date, focusField, request) => {
    setRequestModal({
      isOpen: true,
      record: { workDate: date, missing: true },
      focusField,
      correctedCheckIn: request ? punchInputValue(request.correctedCheckIn) : '',
      correctedCheckOut: request ? punchInputValue(request.correctedCheckOut) : '',
      reason: request?.reason || '',
      submitting: false
    });
  };

  const handleRequestSubmit = async (e) => {
    e.preventDefault();
    if (!requestModal.record) return;

    try {
      setRequestModal(prev => ({ ...prev, submitting: true }));
      if (requestModal.record.missing) {
        await employeePortalAPI.requestMissingLog({
          date: requestModal.record.workDate,
          correctedCheckIn: `${requestModal.correctedCheckIn}:00+08:00`,
          correctedCheckOut: `${requestModal.correctedCheckOut}:00+08:00`,
          reason: requestModal.reason
        });
      } else {
        await employeePortalAPI.requestApproval({
          odooAttendanceId: requestModal.record.id,
          date: requestModal.record.checkIn ? String(requestModal.record.checkIn).slice(0, 10) : range.startDate,
          checkIn: requestModal.record.checkIn,
          checkOut: requestModal.record.checkOut,
          correctedCheckIn: requestModal.correctedCheckIn ? new Date(requestModal.correctedCheckIn).toISOString() : undefined,
          correctedCheckOut: requestModal.correctedCheckOut ? new Date(requestModal.correctedCheckOut).toISOString() : undefined,
          reason: requestModal.reason
        });
      }

      showToast('success', 'Submitted for L1 Approval successfully');
      setRequestModal(prev => ({ ...prev, isOpen: false }));
      loadAttendance(range);
    } catch (err) {
      showToast('error', err.response?.data?.error || 'Failed to submit approval request');
      setRequestModal(prev => ({ ...prev, submitting: false }));
    }
  };

  const submitOvertime = async (event) => {
    event.preventDefault();
    const { record, hours, reason } = overtimeModal;
    setOvertimeModal(prev => ({ ...prev, submitting: true, error: '' }));
    try {
      await employeePortalAPI.requestOvertime({
        odooAttendanceId: record.id,
        date: record.workDate,
        overtimeHours: Number(hours),
        reason
      });
      setOvertimeModal(null);
      showToast('success', 'Overtime submitted for L1 approval');
      loadAttendance(range);
    } catch (err) {
      setOvertimeModal(prev => ({
        ...prev,
        submitting: false,
        error: err.response?.data?.error || 'Failed to submit overtime request'
      }));
    }
  };

  const handleAction = async () => {
    if (!actionModal.approval) return;
    try {
      setActionModal(prev => ({ ...prev, submitting: true }));
      await employeePortalAPI.takeApprovalAction({
        approvalId: actionModal.approval._id,
        expectedStatus: actionModal.approval.status,
        action: actionModal.action,
        notes: actionModal.notes
      });

      showToast('success', `${actionModal.approval.requestType === 'OVERTIME' ? 'Overtime' : 'Attendance'} ${actionModal.action === 'APPROVE' ? 'approved' : 'rejected'} successfully`);
      setActionModal(prev => ({ ...prev, isOpen: false }));
      if (activeTab === 'approvals') {
        loadPendingApprovals();
      }
      loadAttendance(range);
    } catch (err) {
      showToast('error', err.response?.data?.error || 'Action failed');
      setActionModal(prev => ({ ...prev, submitting: false }));
    }
  };

  // Status badge helper
  const renderStatusBadge = (status) => {
    switch (status) {
      case 'Valid':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 border border-emerald-200">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            Valid
          </span>
        );
      case 'Invalid':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 border border-red-200">
            <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
            Invalid
          </span>
        );
      case 'For L1 Approval':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 border border-amber-200">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
            For L1 Approval
          </span>
        );
      case 'For L2 Approval':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 border border-blue-200">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>
            For L2 Approval
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700">
            {status || 'Unknown'}
          </span>
        );
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 pb-12">
      {/* Employee Top Navbar */}
      <header className="bg-slate-900 text-white shadow">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-indigo-600 flex items-center justify-center font-bold text-white shadow-sm">
              {(employee?.name || user?.employeeName || user?.username || 'E').charAt(0).toUpperCase()}
            </div>
            <div>
              <h1 className="text-base font-bold text-white leading-tight">ESPRO Employee Portal</h1>
              <p className="text-xs text-slate-300">
                Logged in as <span className="font-semibold text-white">{employee?.name || user?.employeeName || user?.username}</span>
              </p>
            </div>
          </div>
          <button
            onClick={logout}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors"
          >
            Sign Out
          </button>
        </div>
        <div className="max-w-6xl mx-auto px-4 pb-3 flex gap-2 text-sm">
          {user?.managerScope && (
            <button onClick={() => navigate('/employee/schedules')} className="rounded-lg px-3 py-2 font-semibold text-orange-300 hover:bg-slate-800 hover:text-orange-200 transition-colors">Schedule</button>
          )}
          <button
            onClick={() => navigate('/employee/payslips')}
            className="rounded-lg px-3 py-2 font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition-colors"
          >
            Payslips
          </button>
          <button
            onClick={() => {
              setActiveTab('timesheet');
              setSearchParams({});
            }}
            className={`rounded-lg px-3 py-2 font-semibold transition-colors ${
              activeTab === 'timesheet'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-200 hover:bg-slate-800 hover:text-white'
            }`}
          >
            Timesheet
          </button>
          {(isApprover !== false || user?.role === 'admin' || pendingReviewsCount > 0 || activeTab === 'approvals') && (
            <button
              onClick={() => {
                setActiveTab('approvals');
                setSearchParams({ tab: 'approvals' });
              }}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-2 font-semibold transition-colors ${
                activeTab === 'approvals'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-200 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span>Approvals</span>
              {pendingReviewsCount > 0 && (
                <span className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {pendingReviewsCount}
                </span>
              )}
            </button>
          )}
        </div>
      </header>

      {/* Main Container */}
      <main className="mx-auto max-w-6xl px-4 pt-8">
        {/* Flash Message */}
        {message.text && (
          <div className={`mb-5 p-3 rounded-xl border text-sm flex items-center justify-between ${
            message.type === 'error' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}>
            <span>{message.text}</span>
            <button onClick={() => setMessage({ type: '', text: '' })} className="font-bold ml-2">✕</button>
          </div>
        )}

        {/* Page title – adapts to active tab */}
        <div className="mb-6">
          <h2 className="text-xl sm:text-2xl font-bold text-gray-900">
            {activeTab === 'timesheet' ? 'My Timesheet' : 'Attendance Approvals'}
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            {activeTab === 'timesheet'
              ? 'Attendance logs synchronized from Odoo and approval workflow.'
              : 'Review time-log corrections and overtime requests.'}
          </p>
        </div>

        {/* TAB 1: MY TIMESHEET */}
        {activeTab === 'timesheet' && (
          <>
            {/* Approvers Info Strip */}
            {employee && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-2.5 text-xs text-indigo-900">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-indigo-800">Assigned Approvers:</span>
                  <span>
                    L1: <strong className="text-indigo-950">{employee.l1ApproverName || 'None assigned'}</strong>
                  </span>
                  <span className="text-indigo-300">•</span>
                  <span>
                    L2: <strong className="text-indigo-950">{employee.l2ApproverType === 'NONE' || !employee.l2ApproverName ? 'None' : employee.l2ApproverName}</strong>
                  </span>
                </div>
                <span className="text-[11px] text-indigo-600">
                  Invalid attendance triggers L1 approval{employee.l2ApproverType !== 'NONE' && employee.l2ApproverName ? ' then L2 approval' : ''}.
                </span>
              </div>
            )}

            {requestLock.lockedThrough && (
              <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <div className="font-semibold">Attendance request deadline is closed</div>
                <div className="mt-0.5 text-xs text-amber-800">
                  New correction and overtime requests for attendance dated {requestLock.lockedThrough} or earlier are locked. Existing requests can still be reviewed.
                </div>
              </div>
            )}

            {!requestLock.lockedThrough && requestLock.scheduledAt && requestLock.scheduledLockedThrough && (
              <div className="mb-5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                <div className="font-semibold">Upcoming attendance request deadline</div>
                <div className="mt-0.5 text-xs text-indigo-800">
                  Requests for {requestLock.scheduledLockedThrough} and earlier will close on{' '}
                  {new Date(requestLock.scheduledAt).toLocaleString('en-PH', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone: 'Asia/Manila'
                  })} (Manila time).
                </div>
              </div>
            )}

            {!requestLock.lockedThrough && !requestLock.scheduledAt && requestLock.automatic?.enabled && requestLock.automatic?.nextLock && (
              <div className="mb-5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                <div className="font-semibold">Upcoming attendance request deadline</div>
                <div className="mt-0.5 text-xs text-indigo-800">
                  Requests for {requestLock.automatic.nextLock.cutoffEnd} and earlier will close automatically on{' '}
                  {new Date(requestLock.automatic.nextLock.scheduledAt).toLocaleString('en-PH', {
                    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila'
                  })} (Manila time).
                </div>
              </div>
            )}

            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-100 px-4 py-2">
              <div className="text-sm font-semibold text-slate-800">
                Payroll cutoff <span className="ml-2 tabular-nums">{range.startDate} – {range.endDate}</span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={loading || page >= 2}
                  onClick={() => setPage(current => current + 1)}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  ← Previous cutoff
                </button>
                <button
                  type="button"
                  disabled={loading || page === 0}
                  onClick={() => setPage(current => current - 1)}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Next cutoff →
                </button>
              </div>
            </div>

            {error && (
              <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
            )}

            {loading ? (
              <div className="flex justify-center py-16" role="status" aria-label="Loading time logs">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
              </div>
            ) : !error && (
              <div className="overflow-x-auto rounded-lg border border-slate-300">
                <table className="w-full min-w-[740px] text-left text-sm text-slate-900">
                  <thead className="border-b border-slate-300 bg-slate-200 text-xs font-semibold text-slate-700">
                    <tr>
                      {['Date', 'Day', 'Time In', 'Time Out', 'Hours', 'Status', 'Actions'].map(label => (
                        <th key={label} scope="col" className="whitespace-nowrap px-3 py-2">{label}</th>
                      ))}
                    </tr>
                  </thead>
                  {getTimeLogDays(range, records).map(({ key, date, punches }, index) => (
                    <tbody key={key} className={index % 2 === 0 ? 'bg-blue-50' : 'bg-slate-100'}>
                      {(punches.length ? punches : [null]).map((record, punchIndex) => {
                        const missingRequest = !record && missingLogRequests.find(request => request.date === key);
                        const dayLocked = requestLock.lockedThrough && key <= requestLock.lockedThrough;
                        const canAdd = !record && !dayLocked && (!missingRequest || missingRequest.status === 'Invalid');
                        const canRequestCorrection = record?.status === 'Valid' || record?.status === 'Invalid';
                        const canCorrect = canRequestCorrection && !record.requestLocked;
                        const openPunch = field => {
                          if (canAdd) openMissingLogModal(key, field, missingRequest);
                          else if (canCorrect) openRequestModal(record, field);
                        };
                        const overtime = record?.overtimeRequest;
                        const canFileOvertime = record?.status === 'Valid' && record.checkOut && (record.overtimeFilingLimit ?? record.workedHours) >= 0.01 &&
                          (!overtime || overtime.status === 'Invalid');
                        return (
                          <tr key={record?.id || key} className="border-b border-white align-top hover:bg-amber-50">
                            {punchIndex === 0 && (
                              <>
                                <th scope="rowgroup" rowSpan={punches.length || 1} className="whitespace-nowrap px-3 py-2 font-medium tabular-nums">{gridDate.format(date)}</th>
                                <td rowSpan={punches.length || 1} className="px-3 py-2">{weekday.format(date)}</td>
                              </>
                            )}
                            <td onDoubleClick={() => openPunch('in')} className={`whitespace-nowrap px-3 py-2 ${canAdd || canCorrect ? 'cursor-pointer' : ''}`}>
                              {record?.checkIn ? punchTime.format(odooDate(record.checkIn)) : missingRequest ? punchTime.format(odooDate(missingRequest.correctedCheckIn)) : '—'}
                              {record?.approvalDetails?.correctedCheckIn && (
                                <div className="text-xs text-indigo-700">Corrected {formatDateTime(record.approvalDetails.correctedCheckIn)}</div>
                              )}
                            </td>
                            <td onDoubleClick={() => openPunch('out')} className={`whitespace-nowrap px-3 py-2 ${canAdd || canCorrect ? 'cursor-pointer' : ''}`}>
                              {record?.checkOut ? punchTime.format(odooDate(record.checkOut)) : record ? 'Missing' : missingRequest ? punchTime.format(odooDate(missingRequest.correctedCheckOut)) : '—'}
                              {record?.approvalDetails?.correctedCheckOut && (
                                <div className="text-xs text-indigo-700">Corrected {formatDateTime(record.approvalDetails.correctedCheckOut)}</div>
                              )}
                            </td>
                            <td className="px-3 py-2 tabular-nums">{(record?.workedHours || 0).toFixed(2)}</td>
                            <td className="px-3 py-2">
                              {record && renderStatusBadge(record.status)}
                              {missingRequest && renderStatusBadge(missingRequest.status)}
                              {missingRequest?.rejectionReason && <div className="mt-1 text-xs text-red-700">{missingRequest.rejectionReason}</div>}
                              {record?.approvalDetails?.rejectionReason && (
                                <div className="mt-1 text-xs text-red-700">{record.approvalDetails.rejectionReason}</div>
                              )}
                              {overtime && (
                                <div className="mt-1 text-xs font-medium">
                                  OT {overtime.overtimeHours.toFixed(2)} h · {overtimeStatus[overtime.status]}
                                  {overtime.rejectionReason && <div className="text-red-700">{overtime.rejectionReason}</div>}
                                </div>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-xs">
                              {canAdd && (
                                <button type="button" onClick={() => openPunch('in')} className="font-semibold text-indigo-700 hover:underline">
                                  {missingRequest ? 'Refile time log' : 'Add time log'}
                                </button>
                              )}
                              {!record && dayLocked && (!missingRequest || missingRequest.status === 'Invalid') && (
                                <span className="text-slate-600">Requests closed</span>
                              )}
                              {canRequestCorrection && (
                                record.requestLocked ? <span className="text-slate-600">Requests closed</span> : (
                                  <button type="button" onClick={() => openRequestModal(record, 'in')} className="mr-3 font-semibold text-indigo-700 hover:underline">
                                    {record.status === 'Valid' ? 'Edit time log' : 'Request correction'}
                                  </button>
                                )
                              )}
                              {canFileOvertime && (
                                record.overtimeRequestLocked ? <span className="text-slate-600">OT filing closed</span> : (
                                  <button
                                    type="button"
                                    onClick={() => setOvertimeModal({ record, hours: overtime?.overtimeHours ?? '', reason: overtime?.reason ?? '', submitting: false, error: '' })}
                                    className="font-semibold text-indigo-700 hover:underline"
                                  >
                                    {overtime ? 'Refile OT' : 'File OT'}
                                  </button>
                                )
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  ))}
                </table>
              </div>
            )}
          </>
        )}

        {/* TAB 2: PENDING APPROVALS FOR REVIEWERS */}
        {activeTab === 'approvals' && (
          <div className="space-y-4">
            {loadingApprovals ? (
              <div className="flex justify-center py-16">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
              </div>
            ) : pendingApprovals.length === 0 ? (
              <div className="rounded-2xl border bg-white p-12 text-center text-sm text-gray-500">
                No pending timesheet approvals requiring your action.
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border bg-white shadow-sm">
                <div className="hidden grid-cols-[1.5fr_1.5fr_1.5fr_1fr_auto] gap-4 border-b bg-gray-50 px-5 py-3 text-xs font-bold uppercase text-gray-500 sm:grid">
                  <span>Employee</span>
                  <span>Original Punch</span>
                  <span>Request &amp; Reason</span>
                  <span>Stage</span>
                  <span className="text-right">Decision</span>
                </div>
                <div className="divide-y divide-gray-100">
                  {pendingApprovals.map((app) => (
                    <div
                      key={app._id}
                      className="grid gap-3 px-5 py-4 text-sm sm:grid-cols-[1.5fr_1.5fr_1.5fr_1fr_auto] sm:items-center"
                    >
                      {/* Employee info */}
                      <div>
                        <div className="font-semibold text-gray-900">{app.employeeName}</div>
                        <div className="text-xs text-gray-500">{app.employeeId?.position || 'Employee'}</div>
                      </div>

                      {/* Original Punch */}
                      <div className="text-xs space-y-1">
                        <div><span className="text-gray-400">In:</span> {formatDateTime(app.checkIn)}</div>
                        <div className={app.checkOut ? '' : 'text-red-600 font-semibold'}><span className="text-gray-400">Out:</span> {formatDateTime(app.checkOut)}</div>
                      </div>

                      {/* Corrected & Reason */}
                      <div className="text-xs space-y-1">
                        {app.requestType === 'OVERTIME' && (
                          <div className="font-medium text-indigo-700">Overtime · {app.overtimeHours.toFixed(2)} h</div>
                        )}
                        {(app.correctedCheckIn || app.correctedCheckOut) && (
                          <div className="font-medium text-indigo-700">
                            {app.correctedCheckIn && <span>In: {formatDateTime(app.correctedCheckIn)} </span>}
                            {app.correctedCheckOut && <span>Out: {formatDateTime(app.correctedCheckOut)}</span>}
                          </div>
                        )}
                        <div className="text-gray-600 italic">"{app.reason || 'No explanation provided'}"</div>
                      </div>

                      {/* Stage badge */}
                      <div>
                        {renderStatusBadge(app.status)}
                      </div>

                      {/* Actions: Approve / Reject */}
                      <div className="flex sm:justify-end items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setActionModal({ isOpen: true, approval: app, action: 'APPROVE', notes: '', submitting: false })}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 shadow-sm transition-colors"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => setActionModal({ isOpen: true, approval: app, action: 'REJECT', notes: '', submitting: false })}
                          className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 shadow-sm transition-colors"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* MODAL 1: Request Approval for Invalid Attendance */}
      <Modal
        isOpen={requestModal.isOpen}
        onClose={() => setRequestModal(prev => ({ ...prev, isOpen: false }))}
        title={requestModal.record?.missing ? 'Add Time Log' : 'Request Attendance Approval'}
      >
        {requestModal.record && (
          <form onSubmit={handleRequestSubmit} className="space-y-4 text-sm">
            {requestModal.record.missing ? (
              <p className="rounded-lg border bg-gray-50 p-3">
                {requestModal.record.workDate} · Manila time (10:00 AM to 5:00 AM the next day)
              </p>
            ) : (
            <div className="rounded-lg bg-gray-50 p-3 border text-xs text-gray-600 space-y-1">
              <div><span className="font-semibold text-gray-700">Original Time In:</span> {formatDateTime(requestModal.record.checkIn)}</div>
              <div><span className="font-semibold text-gray-700">Original Time Out:</span> {formatDateTime(requestModal.record.checkOut)}</div>
            </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                {requestModal.record.missing ? 'Time In *' : 'Corrected Check In (leave as is if unchanged)'}
              </label>
              <input
                type="datetime-local"
                required={requestModal.record.missing}
                min={requestModal.record.missing ? `${requestModal.record.workDate}T10:00` : undefined}
                autoFocus={requestModal.focusField === 'in'}
                value={requestModal.correctedCheckIn}
                onChange={e => setRequestModal({ ...requestModal, correctedCheckIn: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                {requestModal.record.missing ? 'Time Out' : 'Corrected Check Out'} <span className="text-red-500">*</span>
              </label>
              <input
                type="datetime-local"
                required
                autoFocus={requestModal.focusField === 'out'}
                value={requestModal.correctedCheckOut}
                onChange={e => setRequestModal({ ...requestModal, correctedCheckOut: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Reason <span className="text-red-500">*</span>
              </label>
              <textarea
                required
                rows={3}
                placeholder="e.g. Forgot to clock out before leaving, device offline, etc."
                value={requestModal.reason}
                onChange={e => setRequestModal({ ...requestModal, reason: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setRequestModal(prev => ({ ...prev, isOpen: false }))}
                className="rounded-lg border border-gray-300 px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={requestModal.submitting}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {requestModal.submitting ? 'Submitting…' : 'Submit for L1 Approval'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(overtimeModal)}
        onClose={() => { if (!overtimeModal?.submitting) setOvertimeModal(null); }}
        title="File Overtime"
      >
        {overtimeModal && (
          <form onSubmit={submitOvertime} className="space-y-4 text-sm">
            <p className="rounded-lg border bg-gray-50 p-3">
              {overtimeModal.record.workDate} · {overtimeModal.record.workedHours.toFixed(2)} logged hours
            </p>
            {overtimeModal.error && <p role="alert" className="text-red-700">{overtimeModal.error}</p>}
            <label className="block font-semibold">
              Overtime hours
              <input
                type="number" required min="0.01" max={overtimeModal.record.overtimeFilingLimit ?? overtimeModal.record.workedHours} step="0.01"
                value={overtimeModal.hours}
                onChange={e => setOvertimeModal(prev => ({ ...prev, hours: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal"
              />
            </label>
            <label className="block font-semibold">
              Reason for overtime
              <textarea
                required rows={3} value={overtimeModal.reason}
                placeholder="For example, worked through the scheduled break"
                onChange={e => setOvertimeModal(prev => ({ ...prev, reason: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={overtimeModal.submitting} onClick={() => setOvertimeModal(null)} className="rounded-lg border px-4 py-2">
                Cancel
              </button>
              <button type="submit" disabled={overtimeModal.submitting || !overtimeModal.reason.trim()} className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50">
                {overtimeModal.submitting ? 'Submitting…' : 'Submit for L1 Approval'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODAL 2: Approver Decision Modal */}
      <Modal
        isOpen={actionModal.isOpen}
        onClose={() => setActionModal(prev => ({ ...prev, isOpen: false }))}
        title={`${actionModal.action === 'APPROVE' ? 'Approve' : 'Reject'} ${actionModal.approval?.requestType === 'OVERTIME' ? 'Overtime Request' : 'Timesheet Correction'}`}
      >
        {actionModal.approval && (
          <div className="space-y-4 text-sm">
            <p className="text-gray-700">
              Are you sure you want to <strong className={actionModal.action === 'APPROVE' ? 'text-emerald-700' : 'text-red-700'}>
                {actionModal.action === 'APPROVE' ? 'approve' : 'reject'}
              </strong> the timesheet request for <span className="font-semibold">{actionModal.approval.employeeName}</span>?
            </p>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                {actionModal.action === 'APPROVE' ? 'Optional Notes' : 'Rejection Reason *'}
              </label>
              <textarea
                rows={3}
                required={actionModal.action === 'REJECT'}
                placeholder={actionModal.action === 'APPROVE' ? 'Add any remarks (optional)' : 'Provide reason for rejection'}
                value={actionModal.notes}
                onChange={e => setActionModal({ ...actionModal, notes: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setActionModal(prev => ({ ...prev, isOpen: false }))}
                className="rounded-lg border border-gray-300 px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionModal.submitting || (actionModal.action === 'REJECT' && !actionModal.notes.trim())}
                onClick={handleAction}
                className={`rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-50 ${
                  actionModal.action === 'APPROVE' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {actionModal.submitting ? 'Processing…' : (actionModal.action === 'APPROVE' ? 'Confirm Approval' : 'Confirm Rejection')}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default EmployeeTimesheetPage;
