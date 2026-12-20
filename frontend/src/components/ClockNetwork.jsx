import { useEffect, useState } from 'react';
import api from '../services/api';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Textarea } from './ui/textarea';

export default function ClockNetwork() {
  const [value, setValue] = useState('');
  const [ip, setIp] = useState('');
  const [network, setNetwork] = useState(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api.get('/clock-network').then(result => {
      setNetwork(result);
      setIp(result.ip);
      setValue(result.ips.join('\n'));
    }).catch(() => setMessage('Cannot load attendance network settings.'));
  }, []);
  async function save(source) {
    if (source && !window.confirm(source === network.source ? 'Cancel the pending payroll switch?' :
      `Switch payroll to ${source === 'CAFE' ? 'Espro' : 'Odoo'} on ${network.nextDate} at 5 AM Manila time? Close outstanding shifts first.`)) return;
    setSaving(true);
    try {
      const result = await api.put('/clock-network', source
        ? { source, revision: network.revision, nextDate: network.nextDate }
        : { ips: value.split(/[\s,]+/).filter(Boolean) });
      if (result.ips) {
        setNetwork(result);
        setValue(result.ips.join('\n'));
        setIp(result.ip);
      }
      setMessage(source ? 'Payroll settings updated.' : 'Attendance networks saved.');
    } catch (e) { setMessage(e.response?.data?.error || 'Could not save networks.'); }
    finally { setSaving(false); }
  }
  return <Card className="mb-6">
    <CardHeader><CardTitle>Attendance Wi-Fi</CardTitle></CardHeader>
    <CardContent className="space-y-3 text-sm">
      <p>Connect to café Wi-Fi before adding this network. Update the list if your internet provider changes your public IP. An empty list blocks all punches.</p>
      <label className="block" htmlFor="ips">Allowed public IP addresses, one per line</label>
      <Textarea id="ips" disabled={!ip || saving} value={value} onChange={e => { setValue(e.target.value); setMessage(''); }} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={!ip || saving} onClick={() => {
          setValue([...new Set([...value.split(/[\s,]+/).filter(Boolean), ip])].join('\n'));
          setMessage('');
        }}>Add current IP {ip}</Button>
        <Button type="button" disabled={!ip || saving} onClick={() => save()}>Save networks</Button>
      </div>
      {network?.source && <section className="space-y-3 border-t pt-4">
        <h3 className="font-semibold">Payroll attendance source</h3>
        <p>{network.source === 'CAFE' ? 'Espro punches count toward payroll.' :
          'Odoo is used for payroll. Espro check-ins and check-outs are saved for beta testing only.'}</p>
        <label className="flex items-center gap-3 font-medium">
          <input type="checkbox" role="switch" className="h-5 w-5 accent-slate-900"
            checked={network.nextSource === 'CAFE'}
            disabled={saving || value !== network.ips.join('\n') || (!network.ips.length && network.nextSource !== 'CAFE')}
            onChange={e => save(e.target.checked ? 'CAFE' : 'ODOO')} />
          Use Espro for payroll starting {network.nextDate} at 5 AM Manila time
        </label>
        {network.source !== network.nextSource && <p className="text-amber-800">
          Scheduled switch to {network.nextSource === 'CAFE' ? 'Espro' : 'Odoo'}. Toggle again to cancel.
        </p>}
        <p className="text-slate-500">Saving Wi-Fi enables recording. Beta punches stay excluded permanently.</p>
      </section>}
      <p role="status">{message}</p>
    </CardContent>
  </Card>;
}
