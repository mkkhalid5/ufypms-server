const pool = require('../db');
const { verifyToken } = require('../utils/auth');

//* 1. Check korbe user login kora ache kina (Token verify)
const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token nai, age login koro' });
    }

    const token = authHeader.split(' ')[1]; // "Bearer <token>" theke sudhu token-ta nilam
    const decoded = verifyToken(token);     // Token verify kore { userId, role } pelam

    const result = await pool.query(
      `SELECT id, organization_id, department_id, batch_id, full_name, email, role
       FROM users
       WHERE id = $1 AND deleted_at IS NULL`,
      [decoded.userId]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'User pawa jayni' });
    }

    req.user = result.rows[0]; // Porer controller-e req.user diye user info pabo
    next();                    // Sob thik thakle porer step-e jabe
  } catch (err) {
    return res.status(401).json({ error: 'Invalid ba expired token' });
  }
};

// 2. Check korbe ei route-e user-er role allow ache kina
const authorize = (...allowedRoles) => {
  return (req, res, next) => {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Tomar ei kaj korar permission nei' });
    }
    next();
  };
};

module.exports = { authenticate, authorize };