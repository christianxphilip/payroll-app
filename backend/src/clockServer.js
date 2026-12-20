import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import auth from './routes/authRoutes.js';
import clock from './routes/clockRoutes.js';
import { Punch } from './services/cafeAttendance.js';
import { errorHandler } from './middleware/errorHandler.js';

for (const key of ['ADMIN_PASSWORD', 'JWT_SECRET', 'MONGODB_URI', 'ATTENDANCE_START_DATE']) {
  if (!process.env[key]) throw new Error('Missing ' + key);
}
const app = express();
app.use(cors(), express.json({ limit: '16kb' }));
app.use('/api/auth', auth);
app.use('/api', clock);
app.get('/health', (_, res) => res.sendStatus(mongoose.connection.readyState === 1 ? 200 : 503));
app.use(errorHandler);
await mongoose.connect(process.env.MONGODB_URI, { maxPoolSize: 8 });
await Punch.init();
app.listen(9001, '0.0.0.0');
