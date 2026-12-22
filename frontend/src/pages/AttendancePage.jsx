import { workedToday } from '../lib/workedToday';
import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { time } from '../components/EmployeeLayout';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Badge } from '../components/ui/badge';

const zone = { timeZone: 'Asia/Manila' };
const dateLabel = value => new Date(value).toLocaleDateString('en-US', { ...zone, month: 'short', day: 'numeric', year: 'numeric' });

function duration(start, end, compact = false) {
  const minutes = Math.max(0, Math.floor((new Date(end) - new Date(start)) / 60000));
  if (!minutes) return compact ? '<1 min' : 'Less than a minute';
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function PunchTime({ label, value, now }) {
  return <div className="min-w-0 px-1 text-center">
    <dt className="text-xs font-semibold uppercase tracking-widest text-slate-600">{label}</dt>
    <dd className="mt-1 text-xl font-bold tabular-nums tracking-tight sm:text-2xl">
      {value ? <time dateTime={value}>{time(value)}</time> :
        <span className="text-slate-400"><span aria-hidden="true">—</span><span className="sr-only">Not recorded</span></span>}
    </dd>
    {value && dateLabel(value) !== dateLabel(now) && <dd className="text-xs">{dateLabel(value)}</dd>}
  </div>;
}

function PunchIcon({ out }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={out ? 'M10 3H4v18h6 M9 12h12m-5-5 5 5-5 5' : 'M14 3h6v18h-6 M3 12h12m-5-5 5 5-5 5'} />
  </svg>;
}

function ClockPanel({ data, busy, now, error, refresh }) {
  const [saved, setSaved] = useState('');
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(''), 2500);
    return () => clearTimeout(timer);
  }, [saved]);

  const active = Boolean(data.open);
  const punch = data.open || data.last;
  const status = error ? 'Status unconfirmed' : !data.enabled ? 'Schedule preview' :
    active ? 'Checked in' : punch ? 'Checked out' : 'Not checked in';
  const style = error || !punch || !data.enabled ? 'border-slate-200 bg-slate-50 text-slate-800' :
    active ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-blue-200 bg-blue-50 text-blue-900';

  async function record() {
    const result = await refresh(active ? 'out' : 'in');
    const timestamp = active ? result?.last?.checkOut : result?.open?.checkIn;
    if (timestamp) setSaved(`${active ? 'Check-out' : 'Check-in'} saved at ${time(timestamp)}`);
  }

  return <>
    <section className={`rounded-xl border px-2 py-4 ${style}`} aria-label="Latest attendance">
      <h1 role="status" className="flex items-center justify-center gap-2 text-center text-2xl font-bold tracking-tight">
        <svg aria-hidden="true" className="h-6 w-6 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <path d={error ? 'M12 7v6m0 4h.01' : active ? 'M12 6v6l4 2' : punch ? 'm7 12 3 3 7-7' : 'M8 12h8'} />
        </svg>
        {status}
      </h1>
      <p className="mt-1 text-center text-sm font-medium">
        {error ? 'Last known times' : punch ?
          `${active ? 'Time elapsed' : 'Last shift'} · ${duration(punch.checkIn, punch.checkOut || now)}`
          : 'No punches today'}
      </p>
      <dl className="mx-1 mt-4 grid grid-cols-2 divide-x divide-slate-900/15 border-t border-slate-900/10 pt-3">
        <PunchTime label="Time in" value={punch?.checkIn} now={now} />
        <PunchTime label="Time out" value={punch?.checkOut} now={now} />
      </dl>
    </section>
    <div>
      <Button className={`h-14 w-full rounded-xl text-lg font-semibold [&_svg]:size-5 ${saved ? 'bg-emerald-800 text-sm disabled:opacity-100' : active ? 'bg-slate-900 hover:bg-slate-800' : 'bg-emerald-700 hover:bg-emerald-800'}`}
        disabled={!!error || !!busy || !!saved || !data.enabled || !data.onSite}
        onClick={record}>
        {!saved && <PunchIcon out={active} />}
        <span aria-live="polite">{saved || (busy === 'in' || busy === 'out' ? 'Saving…' : active ? 'Check out' : 'Check in')}</span>
      </Button>
      {(!data.enabled || !data.onSite) && <p className="mt-2 text-center text-sm text-slate-600">{!data.enabled ? 'Continue using Odoo for attendance.' : 'Connect to café Wi-Fi to record attendance.'}</p>}
    </div>
  </>;
}

function AttendanceHistory({ history, now }) {
  const total = history && workedToday(history, now);
  const minutes = Math.floor(total / 60000);
  return <section className="border-t pt-4" aria-labelledby="history-heading">
    <h2 id="history-heading" className="mb-3 text-sm font-semibold">Today’s attendance history</h2>
    {!history ? <p className="text-sm text-slate-500">History temporarily unavailable.</p>
      : !history.length ? <p className="text-sm text-slate-500">No check-ins yet today.</p>
      : <table aria-labelledby="history-heading" className="w-full text-left text-sm tabular-nums">
        <thead className="text-xs text-slate-600">
          <tr>
            <th scope="col" className="pb-2 pl-2 font-medium">Time in</th>
            <th scope="col" className="pb-2 font-medium">Time out</th>
            <th scope="col" className="pb-2 pr-2 text-right font-medium">Duration</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {history.map(({ id, checkIn, checkOut }) => (
            <tr key={id} className={checkOut ? 'text-slate-800' : 'bg-emerald-50 text-emerald-900'}>
              <td className="rounded-l-lg py-3 pl-2 font-medium">
                <time dateTime={checkIn}>{time(checkIn)}</time>
                {dateLabel(checkIn) !== dateLabel(now) && <span className="block text-xs">{dateLabel(checkIn)}</span>}
              </td>
              <td className="py-3">{checkOut ? <time dateTime={checkOut}>{time(checkOut)}</time>
                : <span className="text-xs font-semibold">In progress</span>}</td>
              <td className="rounded-r-lg py-3 pr-2 text-right">
                {duration(checkIn, checkOut || now, true)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>}
    {history && <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-slate-900 px-3 py-3 text-white">
      <div>
        <p className="text-sm font-semibold">Total worked today</p>
        {history.some(entry => !entry.checkOut) &&
          <p className="text-xs text-slate-300">Includes current shift</p>}
      </div>
      <strong className="whitespace-nowrap text-lg tabular-nums">
        {total > 0 && !minutes ? '<1 min' : `${Math.floor(minutes / 60)}h ${minutes % 60}m`}
      </strong>
    </div>}
  </section>;
}

export default function AttendancePage() {
  const { data, busy, now, error, refresh, permission, setPermission } = useOutletContext();
  return <main className="mx-auto max-w-md px-3 py-4 sm:py-8">
    {error && <div role="alert" className="mb-4 text-sm text-red-700">{error} <Button variant="outline" onClick={() => refresh()}>Refresh</Button></div>}
    {!data ? !error && 'Loading attendance…' : <Card className="rounded-2xl shadow-sm">
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-semibold">{data.name}</p>
            <p className="text-sm text-slate-500">{new Date(now).toLocaleDateString('en-US', { ...zone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</p>
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{new Date(now).toLocaleTimeString('en-US', zone)}</p>
        </div>
        <ClockPanel {...{ data, busy, now, error, refresh }} />
        {data.enabled && data.payrollSource === 'ODOO' && <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <strong>Beta · Record only</strong>
          <p>Keep checking in and out in Odoo for payroll.</p>
        </div>}
        {data.payrollSource === 'CAFE' && data.open?.payrollEligible === false &&
          <p role="status">This open shift was a beta check-in. Check out before recording a payroll shift.</p>}
        <h2 className="border-t pt-4 text-sm font-semibold">Today’s schedule</h2>
        {!data.shifts.length && <p className="text-sm text-slate-500">No shifts scheduled today</p>}
        {data.shifts.map((s,i) => {
          const late = Math.floor((s.arrival ? Date.parse(s.arrival) : now) / 60000) - Math.floor(s.start / 60000);
          return <div key={i} className="flex flex-wrap items-center justify-between gap-2">
            <div>{time(s.start)} – {time(s.end)}<p className="text-xs text-slate-500">{s.name}</p></div>
            {data.enabled && late > 0 ? <Badge variant="destructive">{!s.arrival && now >= s.end ? 'Missed' : late + ' min late'}</Badge> : s.arrival && <Badge>On time</Badge>}
          </div>;
        })}
        <AttendanceHistory history={data.history} now={now} />
        {data.enabled && permission === 'default' && <Button variant="outline" className="w-full" onClick={async () => setPermission(await Notification.requestPermission())}>Enable shift reminders</Button>}
      </CardContent>
    </Card>}
  </main>;
}
