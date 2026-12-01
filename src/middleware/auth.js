const { currentUser } = require('../services/auth.service');

function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/login');

  currentUser(req.session.user.id)
    .then(user => {
      if (!user) {
        return req.session.destroy(error => {
          if (error) return next(error);
          res.clearCookie('connect.sid');
          res.redirect('/login');
        });
      }

      req.session.user = user;
      res.locals.user = user;
      next();
    })
    .catch(next);
}

function requirePermission(code) {
  return (req, res, next) => {
    if (!req.session.user) return res.redirect('/login');
    if (!req.session.user.permissions.includes(code)) {
      return res.status(403).render('errors/403', { title: 'Access denied' });
    }
    next();
  };
}

function requireAdmin(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  if (req.session.user.role_name !== 'Administrator') {
    return res.status(403).render('errors/403', { title: 'Access denied' });
  }
  next();
}

function requireMasterPermission(req, res, next) {
  const permissions = {
    chemicals: 'CHEMICAL_MASTER_ACCESS',
    vendors: 'VENDOR_MASTER_ACCESS',
    glassware: 'GLASSWARE_MASTER_ACCESS',
    equipment: 'EQUIPMENT_MASTER_ACCESS'
  };
  const permission = permissions[req.params.type];
  if (!permission) return next();
  if (!req.session.user) {
    return res.status(403).render('errors/403', { title: 'Access denied' });
  }
  if (!req.session.user.permissions.includes(permission)) {
    return res.status(403).render('errors/403', { title: 'Access denied' });
  }
  next();
}

module.exports = { requireAuth, requirePermission, requireAdmin, requireMasterPermission };
