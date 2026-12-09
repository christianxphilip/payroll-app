import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { thirteenthMonthAPI } from '../services/api';

const money = value => `₱ ${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatPeriodDate = value => new Intl.DateTimeFormat('en-PH', {
  year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC'
}).format(new Date(value));

const ThirteenthMonthPayslipPage = () => {
  const { runId, entryId } = useParams(); const navigate = useNavigate();
  const [data,setData] = useState(null); const [error,setError] = useState('');
  useEffect(() => { thirteenthMonthAPI.getPayslip(runId,entryId).then(response => setData(response.data || response)).catch(err => setError(err.response?.data?.error || 'Failed to load payslip')); },[runId,entryId]);
  if (error) return <div className="p-6 text-red-700">{error}</div>;
  if (!data) return <div className="p-6">Loading payslip…</div>;
  const { run, entry, employee, actualPayRunBreakdown } = data;
  const payRuns = actualPayRunBreakdown?.rows || [];
  const breakdownTotal = payRuns.reduce((sum, payRun) => sum + payRun.eligibleBasicPay, 0);
  const reconstructedDifference = actualPayRunBreakdown?.reconstructed &&
    Math.abs(breakdownTotal - entry.actualBasicSalary) >= 0.005;
  return <div className="max-w-3xl mx-auto px-2 sm:px-4 py-5"><style>{`@media print{.no-print{display:none!important}body{background:white}.pay-run-breakdown tr{break-inside:avoid;page-break-inside:avoid}}`}</style>
    <div className="no-print flex justify-between mb-4"><button onClick={() => navigate(`/payroll/13th-month/${runId}`)} className="text-blue-600">← Back</button><button onClick={() => window.print()} className="px-4 py-2 bg-gray-900 text-white rounded-lg">Print Payslip</button></div>
    <div className="bg-white border shadow-sm rounded-xl p-5 sm:p-8"><div className="text-center border-b pb-5"><div className="text-xl font-bold text-orange-600">ESPRO Coffee</div><h1 className="text-2xl font-bold mt-2">13th Month Pay Payslip</h1><div className="text-sm text-gray-500">Coverage: {new Date(run.coverageStart).toLocaleDateString()} – {new Date(run.coverageEnd).toLocaleDateString()}</div></div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-5 text-sm"><div><div className="text-xs uppercase text-gray-500 font-bold">Employee</div><div className="font-bold text-lg">{entry.employeeName}</div><div className="text-gray-500">{employee?.position || ''}</div></div><div className="sm:text-right"><div className="text-xs uppercase text-gray-500 font-bold">Payment</div><div>Status: <strong>{run.status}</strong></div><div>Payout: {new Date(run.payoutDate).toLocaleDateString()}</div><div>{run.paymentMethod === 'PAY_RUN' ? 'Included in regular pay run' : 'Separate payment'}</div></div></div>
      <div className="rounded-lg border divide-y text-sm"><div className="flex justify-between p-3"><span>Actual eligible basic salary
          {entry.attendanceCorrectionBasicSalary > 0 && (
            <span className="block text-xs text-gray-600">
              Includes {money(entry.attendanceCorrectionBasicSalary)} in regular attendance credits
            </span>
          )}
        </span><strong>{money(entry.actualBasicSalary)}</strong></div><div className="flex justify-between p-3"><span>Projected basic salary through coverage end</span><strong>{money(entry.projectedBasicSalary)}</strong></div>{entry.manualAdjustment !== 0 && <div className="flex justify-between p-3"><span>Adjustment {entry.adjustmentReason && `(${entry.adjustmentReason})`}</span><strong>{money(entry.manualAdjustment)}</strong></div>}<div className="flex justify-between p-3 bg-gray-50"><span>Total eligible basic salary</span><strong>{money(entry.eligibleBasicSalary)}</strong></div><div className="flex justify-between p-4 bg-orange-50 text-lg"><span className="font-bold">13th Month Pay</span><strong className="text-orange-700">{money(entry.thirteenthMonthPay)}</strong></div></div>
      <section aria-labelledby="pay-run-breakdown-heading" className="mt-6">
        <h2 id="pay-run-breakdown-heading" className="mb-2 text-sm font-semibold text-gray-900">
          Eligible basic pay by pay run
        </h2>
        {payRuns.length ? (
          <table className="pay-run-breakdown w-full border-collapse border text-left text-sm">
            <thead className="bg-gray-50 text-gray-700">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">Payroll period</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Eligible basic pay</th>
              </tr>
            </thead>
            <tbody>
              {payRuns.map(payRun => (
                <tr key={payRun.payRunId} className="border-t">
                  <td className="px-3 py-2">{formatPeriodDate(payRun.periodStart)} – {formatPeriodDate(payRun.periodEnd)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {money(payRun.eligibleBasicPay)}
                    {payRun.attendanceCorrectionBasicPay > 0 && (
                      <span className="block text-xs text-gray-600">
                        {money(payRun.attendanceCorrectionBasicPay)} attendance credits
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-gray-600">No pay-run breakdown is available for this payslip.</p>
        )}
        {reconstructedDifference && (
          <p className="mt-2 text-xs text-gray-600">
            Available source pay runs total {money(breakdownTotal)}. The issued payslip recorded {money(entry.actualBasicSalary)} in actual eligible basic salary.
          </p>
        )}
      </section>
      <p className="mt-4 text-[11px] leading-relaxed text-gray-500">Computed as eligible basic salary divided by 12. Actual basic salary is taken from finalized pay runs; projected amounts use published work schedules after the cutoff and may require reconciliation against final payroll.</p>
    </div></div>;
};
export default ThirteenthMonthPayslipPage;
