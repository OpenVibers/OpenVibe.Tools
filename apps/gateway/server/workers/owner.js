'use strict';
// No default owner: with OWNER_USERNAME unset every owner route stays closed.
function ownerGuard({ verify, extractToken, origin, username = process.env.OWNER_USERNAME }) {
    const owner = String(username || '').trim().toLowerCase();
    return async (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (!owner) return res.status(403).json({ error: 'Owner access required' });
        try {
            const claims = await verify(extractToken(req));
            if (!claims || String(claims.username || '').toLowerCase() !== owner) return res.status(403).json({ error: 'Owner access required' });
            if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== origin) return res.status(403).json({ error: 'Origin required' });
            next();
        } catch { res.status(403).json({ error: 'Owner access required' }); }
    };
}
module.exports = { ownerGuard };
