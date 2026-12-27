require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const pool = require('./db');

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors({ origin: process.env.CLIENT_ORIGIN || '*' }));
app.use(morgan('dev'));
app.use(express.json());

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'connected' });
  } catch (err) {
    res.status(500).json({ 
        status: 'error', 
        db: err.message ||  'Connection failed', });
  }
});

app.use('/api/v1/auth', require('./routes/auth.routes'));
app.use('/api/v1/departments', require('./routes/department.routes'));
app.use('/api/v1/academic', require('./routes/academic.routes'));

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});