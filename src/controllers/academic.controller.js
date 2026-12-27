const pool = require('../db');
const { hashPassword, generateTempPassword } = require('../utils/auth');

// 1. DEPT_HEAD: Add Teacher / Supervisor (saves initial_temp_password)
const createTeacher = async (req, res) => {
  const { fullName, email, specialization } = req.body;
  if (!fullName || !email) return res.status(400).json({ error: 'fullName & email required' });

  const tempPassword = generateTempPassword('TCH#');
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (organization_id, department_id, full_name, email, password_hash, initial_temp_password, specialization, role, must_change_password)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'TEACHER',TRUE)
       RETURNING id, full_name, email, specialization, role`,
      [req.user.organization_id, req.user.department_id, fullName.trim(), email.trim().toLowerCase(), hashPassword(tempPassword), tempPassword, specialization || null]
    );
    res.status(201).json({ teacher: rows[0], tempPassword });
  } catch (err) {
    res.status(err.code === '23505' ? 409 : 500).json({ error: err.code === '23505' ? 'Teacher email already exists' : err.message });
  }
};

// 2. DEPT_HEAD: Create Batch
const createBatch = async (req, res) => {
  const { name, academicYear, maxTeamSize = 3 } = req.body;
  if (!name || !academicYear) return res.status(400).json({ error: 'name & academicYear required' });

  try {
    const { rows } = await pool.query(
      `INSERT INTO batches (department_id, name, academic_year, max_team_size)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [req.user.department_id, name.trim(), academicYear.trim(), maxTeamSize]
    );
    res.status(201).json({ batch: rows[0] });
  } catch (err) {
    res.status(err.code === '23505' ? 409 : 500).json({ error: err.code === '23505' ? 'Batch name already exists' : err.message });
  }
};

// 3. DEPT_HEAD: Assign Coordinator (Max 2 per batch)
const assignCoordinator = async (req, res) => {
  const { batchId } = req.params;
  const { teacherId } = req.body;
  if (!teacherId) return res.status(400).json({ error: 'teacherId required' });

  try {
    const countRes = await pool.query('SELECT COUNT(*)::int AS total FROM batch_coordinators WHERE batch_id = $1', [batchId]);
    if (countRes.rows[0].total >= 2) {
      return res.status(409).json({ error: 'Max 2 coordinators allowed per batch' });
    }

    const tchRes = await pool.query(
      "SELECT id FROM users WHERE id = $1 AND department_id = $2 AND role = 'TEACHER' AND deleted_at IS NULL",
      [teacherId, req.user.department_id]
    );
    if (!tchRes.rows[0]) return res.status(404).json({ error: 'Teacher not found in your department' });

    await pool.query(
      'INSERT INTO batch_coordinators (batch_id, user_id, assigned_by) VALUES ($1,$2,$3)',
      [batchId, teacherId, req.user.id]
    );
    res.status(201).json({ message: 'Batch Coordinator assigned', batchId, teacherId });
  } catch (err) {
    res.status(err.code === '23505' ? 409 : 500).json({ error: err.code === '23505' ? 'Already a coordinator for this batch' : err.message });
  }
};

// 4. DEPT_HEAD: Bulk Auto-Generate 20+ Student Accounts
const generateStudents = async (req, res) => {
  const { batchId } = req.params;
  const { rollPrefix, startRoll = 1, count = 20, emailDomain } = req.body;
  if (!rollPrefix || count < 1 || count > 200) {
    return res.status(400).json({ error: 'Valid rollPrefix and count (1-200) required' });
  }

  const client = await pool.connect();
  try {
    // Organization slug theke default domain ber kora (e.g. vu -> vu.edu.bd)
    const orgRes = await client.query('SELECT slug FROM organizations WHERE id = $1', [req.user.organization_id]);
    const domain = (emailDomain && emailDomain.trim()) || `${orgRes.rows[0]?.slug || 'uni'}.edu.bd`;

    await client.query('BEGIN');
    const credentials = [];

    for (let i = 0; i < count; i++) {
      const num = String(startRoll + i).padStart(3, '0');
      const studentRoll = `${rollPrefix}${num}`;
      const email = `${studentRoll.toLowerCase().replace(/[^a-z0-9]/g, '')}@${domain}`;
      const tempPassword = generateTempPassword('STU#');

      await client.query(
        `INSERT INTO users (organization_id, department_id, batch_id, full_name, email, password_hash, initial_temp_password, student_roll, role, must_change_password)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'STUDENT',TRUE)
         ON CONFLICT (organization_id, email) DO NOTHING`,
        [req.user.organization_id, req.user.department_id, batchId, `Student ${studentRoll}`, email, hashPassword(tempPassword), tempPassword, studentRoll]
      );
      credentials.push({ studentRoll, email, tempPassword });
    }

    await client.query(
      `INSERT INTO student_gen_batches (batch_id, created_by, roll_prefix, start_roll, end_roll, total_created)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [batchId, req.user.id, rollPrefix, startRoll, startRoll + count - 1, count]
    );

    await client.query('COMMIT');
    res.status(201).json({ message: `${count} student accounts generated`, credentials });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
};

// 5. DEPT_HEAD: Department Analytics + Teachers, Students & Batches List
const getDeptAnalytics = async (req, res) => {
  const deptId = req.user.department_id;
  try {
    const [teachersRes, studentsRes, batchesRes] = await Promise.all([
      pool.query(
        `SELECT id, full_name, email, specialization, initial_temp_password, created_at
         FROM users WHERE department_id = $1 AND role = 'TEACHER' AND deleted_at IS NULL
         ORDER BY created_at DESC`,
        [deptId]
      ),
      pool.query(
        `SELECT u.id, u.full_name, u.email, u.student_roll, u.initial_temp_password, b.name AS batch_name
         FROM users u LEFT JOIN batches b ON b.id = u.batch_id
         WHERE u.department_id = $1 AND u.role = 'STUDENT' AND u.deleted_at IS NULL
         ORDER BY u.student_roll ASC`,
        [deptId]
      ),
      pool.query(
        `SELECT b.*,
                COALESCE(json_agg(json_build_object('id', u.id, 'full_name', u.full_name))
                         FILTER (WHERE u.id IS NOT NULL), '[]') AS coordinators
         FROM batches b
         LEFT JOIN batch_coordinators bc ON bc.batch_id = b.id
         LEFT JOIN users u ON u.id = bc.user_id
         WHERE b.department_id = $1
         GROUP BY b.id ORDER BY b.created_at DESC`,
        [deptId]
      ),
    ]);

    res.json({
      totals: {
        teachers: teachersRes.rows.length,
        students: studentsRes.rows.length,
        batches: batchesRes.rows.length,
      },
      teachers: teachersRes.rows,
      students: studentsRes.rows,
      batches: batchesRes.rows,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

module.exports = {
  createTeacher,
  createBatch,
  assignCoordinator,
  generateStudents,
  getDeptAnalytics,
};