const pool = require('../db');
const { hashPassword, verifyPassword, signToken } = require('../utils/auth');

// 1. University Admin + Organization Register (Using Transaction)
const registerAdmin = async (req, res) => {
  const { organizationName, organizationSlug, fullName, email, password } = req.body;

  if (!organizationName || !organizationSlug || !fullName || !email || !password) {
    return res.status(400).json({ error: 'Please fill all field correctly' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN'); // Transaction start (if any fail then cancel the process)
    // Step A: Organization create
    const orgResult = await client.query(
      `INSERT INTO organizations (name, slug)
       VALUES ($1, $2)
       RETURNING *`,
      [organizationName.trim(), organizationSlug.trim().toLowerCase()]
    );
    const org = orgResult.rows[0];

    // Step B: University Admin user create
    const hashed = hashPassword(password);
    const userResult = await client.query(
      `INSERT INTO users (organization_id, full_name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'UNI_ADMIN')
       RETURNING id, organization_id, full_name, email, role`,
      [org.id, fullName.trim(), email.trim().toLowerCase(), hashed]
    );
    const admin = userResult.rows[0];

    // Step C: Organization-e admin_user_id update
    await client.query(
      `UPDATE organizations SET admin_user_id = $1 WHERE id = $2`,
      [admin.id, org.id]
    );

    await client.query('COMMIT'); // if all ok then save permanent on DB

    const token = signToken({ userId: admin.id, role: admin.role });
    return res.status(201).json({
      message: 'University & Admin created successfully',
      token,
      organization: { ...org, admin_user_id: admin.id },
      user: admin,
    });
  } catch (err) {
    await client.query('ROLLBACK'); // if any error then undo process
    if (err.code === '23505') {
      return res.status(409).json({ error: 'This University Slug or Email already registered' });
    }
    return res.status(500).json({ error: err.message });
  } finally {
    client.release(); // DB connection pool-e ferot deya
  }
};

// 2. Sob Role-er Login (Admin, Dept Head, Teacher, Student)
const login = async (req, res) => {
  const { organizationSlug, email, password } = req.body;

  if (!organizationSlug || !email || !password) {
    return res.status(400).json({ error: 'organizationSlug, email and password needed' });
  }

  try {
    const result = await pool.query(
      `SELECT u.*
       FROM users u
       JOIN organizations o ON o.id = u.organization_id
       WHERE o.slug = $1 AND u.email = $2 AND u.deleted_at IS NULL`,
      [organizationSlug.trim().toLowerCase(), email.trim().toLowerCase()]
    );

    const user = result.rows[0];
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Email ba password bhul' });
    }

    const token = signToken({ userId: user.id, role: user.role });
    return res.json({
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role,
        department_id: user.department_id,
        batch_id: user.batch_id,
        must_change_password: user.must_change_password,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

// 3. Password Change (Auto-generated student/head first login-e use korbe)
const changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: 'Current password ar min 6-char new password dao' });
  }

  try {
    const result = await pool.query(
      `SELECT password_hash FROM users WHERE id = $1`,
      [req.user.id]
    );

    if (!verifyPassword(currentPassword, result.rows[0].password_hash)) {
      return res.status(400).json({ error: 'Current password mile nai' });
    }

    await pool.query(
  `UPDATE users
   SET password_hash = $1, must_change_password = FALSE, initial_temp_password = NULL
   WHERE id = $2`,
  [hashPassword(newPassword), req.user.id]
);

    return res.json({ message: 'Password updated successfully' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

module.exports = { registerAdmin, login, changePassword };