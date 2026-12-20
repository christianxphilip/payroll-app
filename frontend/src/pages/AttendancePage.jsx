import { useOutletContext } from 'react-router-dom';
import { time } from '../components/EmployeeLayout';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';

export default function AttendancePage() {
  const { data, busy, now, error, refresh, permission, setPermission } = useOutletContext();
  const zone = { timeZone: 'Asia/Manila' };
  return <main className="mx-auto max-w-md px-4 py-8">
    {error && <div role="alert" className="mb-4 text-sm text-red-700">{error} <Button variant="outline" onClick={() => refresh()}>Refresh</Button></div>}
    {!data ? !error && 'Loading attendance…' : <Card>
      <CardHeader className="text-center">
        <CardTitle>{data.name}</CardTitle>
        <p className="text-sm text-slate-500">{new Date(now).toLocaleDateString('en-US', { ...zone, dateStyle: 'full' })}</p>
        <p className="py-3 text-4xl font-semibold tracking-tight tabular-nums">{new Date(now).toLocaleTimeString('en-US', zone)}</p>
        <p role="status" className="text-sm">{!data.enabled ? "Schedule preview" : data.open ? 'Checked in at ' + time(data.open.checkIn) : data.last ? 'Checked out at ' + time(data.last.checkOut) : 'Checked out'}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {data.enabled && data.payrollSource === 'ODOO' && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          <strong>Beta · Record only</strong>
          <p>Keep checking in and out in Odoo for payroll. Espro saves test punches only.</p>
        </div>}
        {data.payrollSource === 'CAFE' && data.open?.payrollEligible === false &&
          <p role="status">This open shift was a beta check-in. Check out before recording a payroll shift.</p>}
        <Button className="h-14 w-full text-lg" disabled={!!error || busy || !data.enabled || !data.onSite}
          onClick={() => refresh(data.open ? 'out' : 'in')}>{busy ? 'Saving…' : data.open ? 'Check out' : 'Check in'}</Button>
        {(!data.enabled || !data.onSite) && <p className="text-center text-sm text-slate-600">{!data.enabled ? 'Continue using Odoo to check in and out until the café clock is activated.' : 'Connect to café Wi-Fi to record attendance.'}</p>}
        <h2 className="border-t pt-4 text-sm font-semibold">Today’s schedule</h2>
        {!data.shifts.length && <p className="text-sm text-slate-500">No shifts scheduled today</p>}
        {data.shifts.map((s,i) => {
          const late = Math.floor((s.arrival ? Date.parse(s.arrival) : now) / 60000) - Math.floor(s.start / 60000);
          return <div key={i} className="flex flex-wrap items-center justify-between gap-2">
            <div>{time(s.start)} – {time(s.end)}<p className="text-xs text-slate-500">{s.name}</p></div>
            {data.enabled && late > 0 ? <Badge variant="destructive">{!s.arrival && now >= s.end ? 'Missed' : late + ' min late'}</Badge> : s.arrival && <Badge>On time</Badge>}
          </div>;
        })}
        {data.enabled && permission === 'default' && <Button variant="outline" className="w-full" onClick={async () => setPermission(await Notification.requestPermission())}>Enable shift reminders</Button>}
      </CardContent>
    </Card>}
  </main>;
}
