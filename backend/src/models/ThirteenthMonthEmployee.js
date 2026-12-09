import mongoose from 'mongoose';

const thirteenthMonthEmployeeSchema = new mongoose.Schema({
  runId: { type: mongoose.Schema.Types.ObjectId, ref: 'ThirteenthMonthRun', required: true, index: true },
  employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
  employeeName: { type: String, required: true },
  actualBasicSalary: { type: Number, default: 0 },
  attendanceCorrectionBasicSalary: { type: Number, default: 0 },
  projectedBasicSalary: { type: Number, default: 0 },
  manualAdjustment: { type: Number, default: 0 },
  adjustmentReason: { type: String, trim: true },
  eligibleBasicSalary: { type: Number, default: 0 },
  thirteenthMonthPay: { type: Number, default: 0 },
  paidAmount: { type: Number, default: 0 },
  finalAttendanceCorrectionBasicSalary: { type: Number, default: null },
  finalActualBasicSalary: { type: Number, default: null },
  finalThirteenthMonthPay: { type: Number, default: null },
  reconciliationDifference: { type: Number, default: null },
  topUpAmount: { type: Number, default: null },
  overpaymentAmount: { type: Number, default: null },
  finalAuditPayRunCount: { type: Number, default: null },
  finalAuditPayRunIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PayRun' }],
  finalAuditedAt: { type: Date, default: null },
  actualPayRunCount: { type: Number, default: 0 },
  actualPayRunIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PayRun' }],
  actualPayRunBreakdown: {
    type: [{
      _id: false,
      payRunId: { type: mongoose.Schema.Types.ObjectId, ref: 'PayRun', required: true },
      periodStart: { type: Date, required: true },
      periodEnd: { type: Date, required: true },
      eligibleBasicPay: { type: Number, required: true },
      attendanceCorrectionBasicPay: { type: Number, default: 0 }
    }],
    default: undefined
  },
  projectedDays: { type: Number, default: 0 },
  projectionUsesWeeklyOffDays: { type: Boolean, default: false },
  weeklyOffDays: [{
    type: String,
    enum: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  }],
  calculationNotes: [{ type: String }]
}, { timestamps: true });

thirteenthMonthEmployeeSchema.index({ runId: 1, employeeId: 1 }, { unique: true });

export default mongoose.model('ThirteenthMonthEmployee', thirteenthMonthEmployeeSchema, 'payroll_app_13thmonthemployees');
