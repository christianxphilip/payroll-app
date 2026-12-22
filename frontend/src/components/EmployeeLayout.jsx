import { Link, Outlet, useLocation } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import api, { employeePortalAPI } from '../services/api';
import { Button } from './ui/button';
import { Badge } from './ui/badge';

const options = { timeZone: 'Asia/Manila' };
export const time = value => new Date(value).toLocaleTimeString('en-US', { ...options, hour: 'numeric', minute: '2-digit' });
const endpoint = '/employee-portal/clock';

export default function EmployeeLayout() {
  const { user, logout } = useAuth();
  const { pathname, search } = useLocation();
  const [data, setData] = useState();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState({});
  const [now, setNow] = useState(Date.now);
  const [permission, setPermission] = useState(window.Notification?.permission);
  const offset = useRef(0);
  const pending = useRef(false);
  const active = search.includes('tab=approvals') ? 'approvals' : pathname.split('/')[2];

  async function refresh(action) {
    if (pending.current) return;
    pending.current = true;
    setBusy(action || 'refresh');
    try {
      const result = action ? await api.post(endpoint, { action, id: data.open?._id }) : await api.get(endpoint);
      offset.current = result.now - Date.now();
      setNow(result.now);
      setData(result);
      setError('');
      return result;
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to confirm attendance. Refresh to check your status.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    refresh();
    const tick = setInterval(() => setNow(Date.now() + offset.current), 1000);
    const poll = setInterval(() => refresh(), 60000);
    const focus = () => refresh();
    window.addEventListener('focus', focus);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
      window.removeEventListener('focus', focus);
    };
  }, []);
  useEffect(() => {
    if (active !== 'attendance') employeePortalAPI.getApproverStatus().then(setReview).catch(() => {});
  }, [active]);

  const current = data?.shifts.find(s => s.arrival && +new Date(data.open?.checkIn) < s.end && now >= s.start);
  const upcoming = data?.enabled && data.shifts.find(s => !s.arrival && s.end > now);
  const leaving = current && now >= current.end - 600000;
  const reminder = leaving ? 'Don’t forget to check out before you leave the shop.'
    : upcoming && !data.open ? `Scheduled today · ${time(upcoming.start)} – ${time(upcoming.end)}` : '';
  const key = `clock-${user.employeeId}-${leaving ? 'out' : 'shift'}-${(leaving ? current : upcoming)?.start}`;
  useEffect(() => {
    if (!reminder || permission !== 'granted' || localStorage.getItem(key)) return;
    try {
      new Notification('Espro', { body: reminder, tag: key });
      localStorage.setItem(key, '1');
    } catch { /* Browsers without desktop notification support retain the inline reminder. */ }
  }, [reminder, key, permission]);

  const links = ['attendance', 'timesheet', 'payslips'];
  if (user.managerScope) links.push('schedules');
  if (review.isApprover || active === 'approvals' || sessionStorage.getItem('employee-is-approver') === 'true') links.push('approvals');
  return <div className="min-h-screen bg-slate-50 text-slate-950">
    <header className="border-b bg-white print:hidden">
      <div className="mx-auto max-w-6xl px-4 py-3">
        <div className="mb-2 flex items-center justify-between gap-3">
          <div><strong className="tracking-widest">ESPRO</strong> <span className="ml-2 text-sm text-slate-500">{user.employeeName || user.username}</span></div>
          <Button variant="outline" size="sm" onClick={logout}>Sign out</Button>
        </div>
        <nav className="flex gap-1 overflow-x-auto">
          {links.map(name => <Button key={name} asChild size="sm" variant={active === name ? 'default' : 'ghost'}>
            <Link className="capitalize" aria-current={active === name ? 'page' : undefined}
              to={name === 'approvals' ? '/employee/timesheet?tab=approvals' : '/employee/' + name}>
              {name}{name === 'approvals' && review.pendingCount > 0 && <Badge variant="secondary">{review.pendingCount}</Badge>}
            </Link>
          </Button>)}
        </nav>
      </div>
      {reminder && <div role="status" className="bg-amber-50 px-4 py-2 text-center text-sm font-medium text-amber-950">{reminder}</div>}
    </header>
    <Outlet context={{ data, busy, now, error, refresh, permission, setPermission, setReview }} />
  </div>;
}
