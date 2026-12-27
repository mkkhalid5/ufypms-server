const pool = require('../db');
const { hashPassword, generateTempPassword } = require('../utils/auth');

// 1. Create Department + Auto-Generate Dept Head (with initial_temp_password)
const createDepartment = async (req, res) => {
  const { name, code, headFullName, headEmail } = req.body;
  if (!name || !code || !headFullName || !headEmail) {
    return res.status(400).json({ error: 'All fields are required' });
  }

  const tempPassword = generateTempPassword('HEAD#');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const deptRes = await client.query(
      'INSERT INTO departments (organization_id, name, code) VALUES ($1,$2,$3) RETURNING *',
      [req.user.organization_id, name.trim(), code.trim().toUpperCase()]
    );
    const dept = deptRes.rows[0];

    const headRes = await client.query(
      `INSERT INTO users (organization_id, department_id, full_name, email, password_hash, initial_temp_password, role, must_change_password)
       VALUES ($1,$2,$3,$4,$5,$6,'DEPT_HEAD',TRUE)
       RETURNING id, full_name, email, role, department_id`,
      [req.user.organization_id, dept.id, headFullName.trim(), headEmail.trim().toLowerCase(), hashPassword(tempPassword), tempPassword]
    );
    const head = headRes.rows[0];

    await client.query('UPDATE departments SET head_user_id = $1 WHERE id = $2', [head.id, dept.id]);
    await client.query('COMMIT');

    res.status(201).json({
      department: { ...dept, head_user_id: head.id },
      departmentHead: { ...head, tempPassword },
    });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(err.code === '23505' ? 409 : 500).json({ error: err.code === '23505' ? 'Dept code or email already exists' : err.message });
  } finally {
    client.release();
  }
};

// 2. List Departments (includes head_temp_password until Head changes it)
const listDepartments = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT d.*, u.full_name AS head_name, u.email AS head_email,
              u.initial_temp_password AS head_temp_password
       FROM departments d
       LEFT JOIN users u ON u.id = d.head_user_id
       WHERE d.organization_id = $1 AND d.deleted_at IS NULL
       ORDER BY d.created_at DESC`,
      [req.user.organization_id]
    );
    res.json({ departments: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// 3. Admin Analytics (totals + dept-wise counts + head_temp_password)
const getAdminAnalytics = async (req, res) => {
  try {
    const { rows: deptStats } = await pool.query(
      `SELECT d.id, d.code, d.name, h.full_name AS head_name, h.email AS head_email,
              h.initial_temp_password AS head_temp_password,
              COUNT(DISTINCT b.id)::int AS batches_count,
              COUNT(DISTINCT CASE WHEN u.role = 'TEACHER' THEN u.id END)::int AS teachers_count,
              COUNT(DISTINCT CASE WHEN u.role = 'STUDENT' THEN u.id END)::int AS students_count
       FROM departments d
       LEFT JOIN users h ON h.id = d.head_user_id
       LEFT JOIN batches b ON b.department_id = d.id
       LEFT JOIN users u ON u.department_id = d.id AND u.deleted_at IS NULL
       WHERE d.organization_id = $1 AND d.deleted_at IS NULL
       GROUP BY d.id, h.full_name, h.email, h.initial_temp_password
       ORDER BY d.created_at DESC`,
      [req.user.organization_id]
    );

    const totals = {
      departments: deptStats.length,
      batches: deptStats.reduce((s, d) => s + d.batches_count, 0),
      teachers: deptStats.reduce((s, d) => s + d.teachers_count, 0),
      students: deptStats.reduce((s, d) => s + d.students_count, 0),
    };
    res.json({ totals, departments: deptStats });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// 4. Change Dept Head (old head -> TEACHER, new head created with temp password)
const changeDeptHead = async (req, res) => {
  const { id } = req.params;
  const { headFullName, headEmail } = req.body;
  if (!headFullName || !headEmail) return res.status(400).json({ error: 'headFullName & headEmail required' });

  const tempPassword = generateTempPassword('HEAD#');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const deptRes = await client.query(
      'SELECT head_user_id FROM departments WHERE id = $1 AND organization_id = $2',
      [id, req.user.organization_id]
    );
    if (!deptRes.rows[0]) throw new Error('Department not found');

    if (deptRes.rows[0].head_user_id) {
      await client.query("UPDATE users SET role = 'TEACHER' WHERE id = $1", [deptRes.rows[0].head_user_id]);
    }

    const headRes = await client.query(
      `INSERT INTO users (organization_id, department_id, full_name, email, password_hash, initial_temp_password, role, must_change_password)
       VALUES ($1,$2,$3,$4,$5,$6,'DEPT_HEAD',TRUE)
       RETURNING id, full_name, email, role`,
      [req.user.organization_id, id, headFullName.trim(), headEmail.trim().toLowerCase(), hashPassword(tempPassword), tempPassword]
    );

    await client.query('UPDATE departments SET head_user_id = $1 WHERE id = $2', [headRes.rows[0].id, id]);
    await client.query('COMMIT');

    res.json({ message: 'Dept Head updated', departmentHead: { ...headRes.rows[0], tempPassword } });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(err.code === '23505' ? 409 : 400).json({ error: err.code === '23505' ? 'Email already exists' : err.message });
  } finally {
    client.release();
  }
};

// 5. Reset Dept Head Password
const resetHeadPassword = async (req, res) => {
  const { id } = req.params;
  const tempPassword = generateTempPassword('HEAD#');

  try {
    const dept = await pool.query(
      'SELECT head_user_id FROM departments WHERE id = $1 AND organization_id = $2',
      [id, req.user.organization_id]
    );
    const headId = dept.rows[0]?.head_user_id;
    if (!headId) return res.status(404).json({ error: 'Dept Head not found' });

    const { rows } = await pool.query(
      `UPDATE users
       SET password_hash = $1, initial_temp_password = $2, must_change_password = TRUE
       WHERE id = $3
       RETURNING email, full_name`,
      [hashPassword(tempPassword), tempPassword, headId]
    );
    res.json({ ...rows[0], tempPassword });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// 6. List All Organization Users (with optional ?role= filter)
const listOrgUsers = async (req, res) => {
  const { role } = req.query;
  try {
    const params = [req.user.organization_id];
    let sql = `SELECT u.id, u.full_name, u.email, u.role, u.student_roll, d.code AS dept_code
               FROM users u LEFT JOIN departments d ON d.id = u.department_id
               WHERE u.organization_id = $1 AND u.deleted_at IS NULL`;
    if (role) {
      params.push(role);
      sql += ' AND u.role = $2';
    }
    sql += ' ORDER BY u.created_at DESC';
    const { rows } = await pool.query(sql, params);
    res.json({ users: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

module.exports = {
  createDepartment,
  listDepartments,
  getAdminAnalytics,
  changeDeptHead,
  resetHeadPassword,
  listOrgUsers,
};