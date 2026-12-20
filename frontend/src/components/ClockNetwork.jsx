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
  async function save(activate = false) {
    if (activate && !window.confirm('Switch attendance to Espro at the next 5 AM Manila time? Close all Odoo shifts before then. This changes the source for payroll.')) return;
    setSaving(true);
    try {
      const result = await api.put('/clock-network', { activate, ips: value.split(/[\s,]+/).filter(Boolean) });
      if (result.ips) {
        setNetwork(result);
        setValue(result.ips.join('\n'));
        setIp(result.ip);
      }
      setMessage(activate ? 'Attendance switch scheduled.' : 'Attendance networks saved.');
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
      {network?.startDate ? <p>Espro attendance starts at 5 AM Manila time on {network.startDate}. Earlier shifts stay in Odoo.</p> :
        network?.ips.includes(ip) && <Button disabled={saving || value !== network.ips.join('\n')} type="button" onClick={() => save(true)}>Activate at next 5 AM</Button>}
      <p role="status">{message}</p>
    </CardContent>
  </Card>;
}
