const crypto = require('crypto');
const jwt = require('jsonwebtoken');

function hashPassword(password){
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');

    return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash){
    const [salt, key] = storedHash.split(':');
    const derived = crypto.scryptSync(password, salt, 64);

    return crypto.timingSafeEqual(Buffer.from(key, 'hex'), derived);
}

function generateTempPassword(prefix = 'TF#'){
    return prefix + crypto.randomBytes(4).toString('hex');
}

function signToken(payload){
    return jwt.sign(payload, process.env.JWT_SECRET, {expiresIn: '7d'});
}

function verifyToken(token){
    return jwt.verify(token, process.env.JWT_SECRET);
}

module.exports = {hashPassword, verifyPassword, generateTempPassword, signToken, verifyToken};