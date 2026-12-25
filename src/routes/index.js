const express = require('express');
const router = express.Router();
const db = require('../config/db');
const auth = require('../services/auth.service');
const inventory = require('../services/inventory.service');
const masters = require('../services/master.service');
const users = require('../services/user.service');
const employeeDirectory = require('../services/employee.service');
const { dashboard } = require('../services/dashboard.service');
const activity = require('../services/activity.service');
const { audit } = require('../services/audit.service');
const { requireAuth, requirePermission, requireAdmin, requireMasterPermission } = require('../middleware/auth');
const { loginLimiter } = require('../middleware/security');

const setFlash = (req, msg, type = 'success') => {
  req.session.flash = { msg, type };
};
const canViewAudit = user =>
  user.role_name === 'Administrator' && user.permissions.includes('AUDIT_VIEW');
const canViewActivityHistory = user =>
  canViewAudit(user) || user.permissions.includes('INVENTORY_HISTORY_VIEW');
const redirectWithInventoryDraft = (req, res) => {
  const draft = { ...req.body };
  delete draft._csrf;
  req.session.inventoryFormDraft = draft;
  return res.redirect('/inventory/new');
};
const masterType = type => ['chemicals', 'vendors', 'glassware', 'equipment'].includes(type) ? type : null;
router.get('/master/:type', requireAuth, requireMasterPermission, async (req, res, next) => {
  const type = masterType(req.params.type);
  if (!type) return res.status(404).render('errors/404', { title: 'Not found' });
  try {
    const config = masters.configFor(type);
    const pageData = await masters.listPage(type, req.query);
    res.render('masters/index', {
      title: `${config.label} master`,
      type,
      config,
      ...pageData
    });
  } catch (error) {
    next(error);
  }
});

router.get('/master/:type/new', requireAuth, requireMasterPermission, (req, res) => {
  const type = masterType(req.params.type);
  if (!type) return res.status(404).render('errors/404', { title: 'Not found' });
  const config = masters.configFor(type);
  res.render('masters/form', {
    title: `Add ${config.label.toLowerCase()}`,
    type,
    config,
    fields: masters.fields(type),
    record: {},
    errors: {},
    action: `/master/${type}/new`
  });
});

router.post('/master/:type/new', requireAuth, requireMasterPermission, async (req, res, next) => {
  const type = masterType(req.params.type);
  if (!type) return res.status(404).render('errors/404', { title: 'Not found' });
  const config = masters.configFor(type);
  try {
    await masters.create(type, req.body, req.session.user);
    setFlash(req, `${config.label} added.`);
    res.redirect(`/master/${type}`);
  } catch (error) {
    if (error.message === 'INVALID_MASTER_DATA' || error.code === 'ER_DUP_ENTRY') {
      return res.status(422).render('masters/form', {
        title: `Add ${config.label.toLowerCase()}`,
        type,
        config,
        fields: masters.fields(type),
        record: req.body,
        errors: error.fields || {},
        formError: error.code === 'ER_DUP_ENTRY' ? `${config.label} already exists.` : null,
        action: `/master/${type}/new`
      });
    }
    if (error.message === 'NOT_FOUND') return res.status(404).render('errors/404', { title: 'Not found' });
    next(error);
  }
});

router.get('/master/:type/:id/edit', requireAuth, requireMasterPermission, async (req, res, next) => {
  const type = masterType(req.params.type);
  if (!type) return res.status(404).render('errors/404', { title: 'Not found' });
  try {
    const config = masters.configFor(type);
    const record = await masters.get(type, req.params.id);
    if (!record) return res.status(404).render('errors/404', { title: 'Not found' });
    res.render('masters/form', {
      title: `Edit ${config.label.toLowerCase()}`,
      type,
      config,
      fields: masters.fields(type),
      record,
      errors: {},
      action: `/master/${type}/${record.id}/edit`
    });
  } catch (error) {
    next(error);
  }
});

router.post('/master/:type/:id/edit', requireAuth, requireMasterPermission, async (req, res, next) => {
  const type = masterType(req.params.type);
  if (!type) return res.status(404).render('errors/404', { title: 'Not found' });
  const config = masters.configFor(type);
  try {
    const record = await masters.get(type, req.params.id);
    if (!record) return res.status(404).render('errors/404', { title: 'Not found' });
    await masters.update(type, req.params.id, req.body, req.session.user);
    setFlash(req, `${config.label} updated.`);
    res.redirect(`/master/${type}`);
  } catch (error) {
    if (error.message === 'INVALID_MASTER_DATA' || error.code === 'ER_DUP_ENTRY') {
      return res.status(422).render('masters/form', {
        title: `Edit ${config.label.toLowerCase()}`,
        type,
        config,
        fields: masters.fields(type),
        record: { ...req.body, id: req.params.id },
        errors: error.fields || {},
        formError: error.code === 'ER_DUP_ENTRY' ? `${config.label} already exists.` : null,
        action: `/master/${type}/${req.params.id}/edit`
      });
    }
    if (error.message === 'NOT_FOUND') return res.status(404).render('errors/404', { title: 'Not found' });
    next(error);
  }
});

router.post('/master/:type/:id/delete', requireAuth, requireMasterPermission, async (req, res, next) => {
  const type = masterType(req.params.type);
  if (!type) return res.status(404).render('errors/404', { title: 'Not found' });
  const config = masters.configFor(type);
  try {
    await masters.remove(type, req.params.id, req.session.user);
    setFlash(req, `${config.label} deleted.`);
  } catch (error) {
    if (error.message === 'MASTER_IN_USE' || error.code === 'ER_ROW_IS_REFERENCED_2') {
      setFlash(req, `This ${config.label.toLowerCase()} cannot be deleted because it is referenced by inventory records.`, 'error');
    } else if (error.message !== 'NOT_FOUND') {
      return next(error);
    } else {
      setFlash(req, `${config.label} was not found.`, 'error');
    }
  }
  res.redirect(`/master/${type}`);
});

router.get('/login', (req, res) => {
  res.render('auth/login', { title: 'Sign in', error: null });
});

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 254);
    const password = String(req.body.password || '');
    const user = await auth.login(email, password);

    if (!user) {
      await audit(null, 'FAILED_LOGIN', 'authentication', null, { username: email }, req.ip);
      return res.status(401).render('auth/login', {
        title: 'Sign in',
        error: 'Invalid email or password.'
      });
    }
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.user = {
        id: user.id,
        name: user.name,
        email: user.email,
        role_id: user.role_id,
        role_name: user.role_name,
        permissions: user.permissions
      };
      req.session.save(saveErr => {
        if (saveErr) return next(saveErr);
        audit(user.id, 'USER_LOGIN', 'system', null, null, req.ip)
          .then(() => res.redirect('/'))
          .catch(error => {
            req.session.destroy(() => next(error));
          });
      });
    });
  } catch (error) {
    next(error);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await audit(req.session.user.id, 'USER_LOGOUT', 'system', null, null, req.ip);
  } catch (error) {
    console.error('Failed to record logout audit:', error);
  }
  req.session.destroy(error => {
    if (error) return next(error);
    res.redirect('/login');
  });
});

router.get('/', requireAuth, requirePermission('DASHBOARD_VIEW'), async (req, res, next) => {
  try {
    res.render('dashboard/index', {
      title: 'Dashboard',
      data: await dashboard(req.session.user)
    });
  } catch (error) {
    next(error);
  }
});

router.get('/inventory', requireAuth, requirePermission('INVENTORY_VIEW'), async (req, res, next) => {
  try {
    const items = await inventory.list(req.session.user, req.query.q);
    res.render('inventory/index', {
      title: 'Inventory',
      items,
      query: req.query.q || ''
    });
  } catch (error) {
    next(error);
  }
});

router.get('/inventory/bills', requireAuth, requirePermission('INVENTORY_VIEW'), async (req, res, next) => {
  try {
    const query = String(req.query.q || '').trim();
    res.render('inventory/bills', {
      title: 'Bill records',
      bills: await inventory.billRecords(query),
      query
    });
  } catch (error) {
    next(error);
  }
});

router.get('/inventory/bills/record', requireAuth, requirePermission('INVENTORY_VIEW'), async (req, res, next) => {
  try {
    const record = await inventory.billRecord(
      req.query.bill_number
    );
    if (!record) return res.status(404).render('errors/404', { title: 'Not found' });
    res.render('inventory/bill-record', {
      title: `Bill ${record.bill_number} record`,
      record,
      preparedBy: req.session.user.name
    });
  } catch (error) {
    if (error.message === 'INVALID_BILL') {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }
    if (error.message === 'FORBIDDEN') {
      return res.status(403).render('errors/403', { title: 'Access denied' });
    }
    next(error);
  }
});

router.get('/inventory/batches', requireAuth, requirePermission('INVENTORY_VIEW'), (req, res) => {
  res.redirect(301, `/inventory/bills${req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''}`);
});

router.get('/inventory/batches/record', requireAuth, requirePermission('INVENTORY_VIEW'), (req, res) => {
  res.redirect(301, '/inventory/bills');
});

router.get('/inventory/chemicals/:id/bills', requireAuth, requirePermission('INVENTORY_VIEW'), async (req, res, next) => {
  try {
    res.json(await inventory.chemicalBills(req.params.id));
  } catch (error) {
    if (error.message === 'NOT_FOUND') {
      return res.status(404).json({ error: 'Chemical not found.' });
    }
    next(error);
  }
});

router.get('/inventory/new', requireAuth, requirePermission('INVENTORY_CREATE'), async (req, res, next) => {
  try {
    const formData = {
      chemicals: await masters.list('chemicals'),
      vendors: await masters.list('vendors'),
      glassware: await masters.active('glassware'),
      equipment: await masters.active('equipment'),
      teamMembers: await users.inventoryTeamMembers(req.session.user.role_name === 'Administrator')
    };
    const draft = req.session.inventoryFormDraft || null;
    delete req.session.inventoryFormDraft;
    res.render('inventory/form', {
      title: 'Add inventory',
      item: null,
      draft,
      ...formData,
      action: '/inventory/new'
    });
  } catch (error) {
    next(error);
  }
});

router.post('/inventory/new', requireAuth, requirePermission('INVENTORY_CREATE'), async (req, res, next) => {
  try {
    const result = await inventory.create(req.body, req.session.user);
    delete req.session.inventoryFormDraft;
    setFlash(
      req,
      result.addedToExistingLine
        ? 'Stock received and added to the existing batch line.'
        : 'Inventory item created.'
    );
    res.redirect('/inventory');
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      setFlash(
        req.body.chemical_form
          ? 'Could not save this batch line. Confirm the chemical batch migration is applied, then retry.'
          : 'Asset code or serial number already exists.',
        'error'
      );
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'FORBIDDEN') {
      return res.status(403).render('errors/403', { title: 'Access denied' });
    }
    if (error.message === 'INVALID_QUANTITY') {
      setFlash(req, 'Enter a valid quantity; count-based stock must use whole numbers.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_CHEMICAL_PRICE') {
      setFlash(req, 'Enter a valid price per package and select a supported GST percentage.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_CHEMICAL_MASTER') {
      setFlash(req, 'Select a registered chemical from the suggestions.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_ITEM_MASTER') {
      setFlash(req, 'Select one registered glassware or equipment master record.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_GLASSWARE_DETAILS') {
      setFlash(req, 'Enter the glassware type, capacity, unit, material, class and graduation.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_EQUIPMENT_DETAILS') {
      setFlash(req, 'Enter a valid equipment type and calibration or warranty details.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_VENDOR_MASTER') {
      setFlash(req, 'Select a registered vendor from the suggestions.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_RECEIVED_BY') {
      setFlash(req, 'Choose an active team member from Received by.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_ITEM_NAME') {
      setFlash(req, 'Enter a valid product name.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_CHEMICAL') {
      setFlash(req, 'Enter a batch number, expiry date, valid container capacity and matching unit.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'INVALID_BILL_NUMBER') {
      setFlash(req, 'Enter a bill number of 100 characters or fewer.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'BATCH_DETAILS_MISMATCH') {
      setFlash(req, 'This batch number already exists with different expiry or manufacturing details.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'AMBIGUOUS_BATCH_LINE') {
      setFlash(req, 'More than one stock line matches this batch, package size, and location. Ask an administrator to review it.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    if (error.message === 'CHEMICAL_TYPE_MISMATCH') {
      setFlash(req, 'The selected chemical type does not match this chemical master.', 'error');
      return redirectWithInventoryDraft(req, res);
    }
    next(error);
  }
});

router.get('/inventory/:id/history', requireAuth, requirePermission('INVENTORY_VIEW'), async (req, res, next) => {
  try {
    const item = await inventory.get(req.params.id);
    if (!item) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    if (!canViewActivityHistory(req.session.user)) {
      return res.status(403).render('errors/403', { title: 'Access denied' });
    }
    res.redirect(`/activity-history?inventory_id=${encodeURIComponent(item.id)}`);
  } catch (error) {
    next(error);
  }
});

router.get('/activity-history', requireAuth, async (req, res, next) => {
  const canAudit = canViewAudit(req.session.user);
  if (!canAudit && !req.session.user.permissions.includes('INVENTORY_HISTORY_VIEW')) {
    return res.status(403).render('errors/403', { title: 'Access denied' });
  }
  if (!canAudit && req.query.view === 'audit') {
    return res.status(403).render('errors/403', { title: 'Access denied' });
  }
  try {
    const query = canAudit ? req.query : { ...req.query, view: 'history' };
    const data = await activity.list(query);
    res.render('dashboard/activity', { title: 'Activity & History', canAudit, ...data });
  } catch (error) {
    next(error);
  }
});

router.get('/history', requireAuth, (req, res) => {
  if (!canViewActivityHistory(req.session.user)) {
    return res.status(403).render('errors/403', { title: 'Access denied' });
  }
  res.redirect('/activity-history');
});

router.get('/assignments', requireAuth, async (req, res, next) => {
  try {
    if (!['Administrator', 'Inventory User'].includes(req.session.user.role_name) ||
        !req.session.user.permissions.includes('ASSIGNMENT_CREATE') &&
        !req.session.user.permissions.includes('ASSIGNMENT_EDIT')) {
      return res.status(403).render('errors/403', { title: 'Access denied' });
    }
    res.render('assignments/index', {
      title: 'Assignments',
      rows: await inventory.assignments(req.session.user, req.query.employee_id)
    });
  } catch (error) {
    if (error.message === 'INVALID_EMPLOYEE') {
      setFlash(req, 'Select a valid employee filter.', 'error');
      return res.redirect('/assignments');
    }
    next(error);
  }
});
router.get('/employees', requireAuth, requirePermission('ASSIGNMENT_CREATE'), async (req, res, next) => {
  try {
    res.render('employees/index', {
      title: 'Employees',
      employees: await employeeDirectory.listAll()
    });
  } catch (error) {
    next(error);
  }
});

router.get('/employees/new', requireAuth, requirePermission('ASSIGNMENT_CREATE'), (req, res) => {
  res.render('employees/form', {
    title: 'Add employee',
    employee: null,
    action: '/employees/new'
  });
});

router.post('/employees/new', requireAuth, requirePermission('ASSIGNMENT_CREATE'), async (req, res, next) => {
  try {
    await employeeDirectory.create(req.body, req.session.user);
    setFlash(req, 'Employee added. You can assign inventory now.');
    res.redirect('/assignments/new');
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      setFlash(req, 'That employee ID is already in use.', 'error');
      return res.redirect('/employees/new');
    }
    if (error.message === 'EMPLOYEE_FIELDS_REQUIRED') {
      setFlash(req, 'Enter an employee ID and name.', 'error');
      return res.redirect('/employees/new');
    }
    next(error);
  }
});

router.get('/employees/:id/edit', requireAuth, requirePermission('ASSIGNMENT_CREATE'), async (req, res, next) => {
  try {
    const employee = await employeeDirectory.get(req.params.id);
    if (!employee) return res.status(404).render('errors/404', { title: 'Not found' });
    res.render('employees/form', {
      title: 'Edit employee',
      employee,
      action: `/employees/${employee.id}/edit`
    });
  } catch (error) {
    next(error);
  }
});

router.post('/employees/:id/edit', requireAuth, requirePermission('ASSIGNMENT_CREATE'), async (req, res, next) => {
  try {
    await employeeDirectory.update(req.params.id, req.body, req.session.user);
    setFlash(req, 'Employee updated.');
    res.redirect('/employees');
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      setFlash(req, 'That employee ID is already in use.', 'error');
      return res.redirect(`/employees/${req.params.id}/edit`);
    }
    if (error.message === 'EMPLOYEE_FIELDS_REQUIRED') {
      setFlash(req, 'Enter an employee ID and name.', 'error');
      return res.redirect(`/employees/${req.params.id}/edit`);
    }
    if (error.message === 'NOT_FOUND') {
      setFlash(req, 'Employee not found.', 'error');
      return res.redirect('/employees');
    }
    next(error);
  }
});

router.post('/employees/:id/status', requireAuth, requirePermission('ASSIGNMENT_CREATE'), async (req, res, next) => {
  try {
    await employeeDirectory.setStatus(req.params.id, req.body.status, req.session.user);
    setFlash(req, req.body.status === 'ACTIVE' ? 'Employee reactivated.' : 'Employee deactivated.');
    res.redirect('/employees');
  } catch (error) {
    if (error.message === 'INVALID_EMPLOYEE_STATUS') {
      setFlash(req, 'Invalid employee status.', 'error');
      return res.redirect('/employees');
    }
    if (error.message === 'NOT_FOUND') {
      setFlash(req, 'Employee not found.', 'error');
      return res.redirect('/employees');
    }
    next(error);
  }
});

router.post('/employees/:id/delete', requireAuth, requirePermission('ASSIGNMENT_CREATE'), async (req, res, next) => {
  try {
    await employeeDirectory.remove(req.params.id, req.session.user);
    setFlash(req, 'Employee deleted.');
    res.redirect('/employees');
  } catch (error) {
    if (error.message === 'EMPLOYEE_HAS_ASSIGNMENTS' || error.code === 'ER_ROW_IS_REFERENCED_2') {
      setFlash(req, 'Employees with assignment history cannot be deleted. Deactivate them instead.', 'error');
      return res.redirect('/employees');
    }
    if (error.message === 'NOT_FOUND') {
      setFlash(req, 'Employee not found.', 'error');
      return res.redirect('/employees');
    }
    next(error);
  }
});

router.get('/assignments/new', requireAuth, requirePermission('ASSIGNMENT_CREATE'), async (req, res, next) => {
  try {
    res.render('assignments/form', {
      title: 'Assign inventory',
      items: await inventory.assignableItems(),
      employees: await employeeDirectory.listActive(),
      action: '/assignments/new'
    });
  } catch (error) {
    next(error);
  }
});

router.post('/assignments/new', requireAuth, requirePermission('ASSIGNMENT_CREATE'), async (req, res, next) => {
  try {
    await inventory.assign(req.body.inventory_id, req.body.employee_id, req.body.quantity, req.body.remarks, req.session.user);
    setFlash(req, 'Item assigned successfully.');
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      res.redirect('/assignments');
    });
  } catch (error) {
    const messages = {
      FORBIDDEN: 'You cannot access this inventory.',
      INVALID_EMPLOYEE: 'Selected employee is not active.',
      INSUFFICIENT: 'Not enough available stock.',
      NOT_FOUND: 'Inventory item not found.',
      INVALID_QUANTITY: 'Enter a valid quantity. Chemical packages and count-based stock must be whole numbers.',
      INVALID_REMARKS: 'Remarks must be 500 characters or fewer.'
    };
    if (messages[error.message]) {
      setFlash(req, messages[error.message], 'error');
      return res.redirect('/assignments/new');
    }
    next(error);
  }
});

router.get('/assignments/:id/edit', requireAuth, requirePermission('ASSIGNMENT_EDIT'), async (req, res, next) => {
  try {
    const row = await inventory.assignment(req.params.id);
    if (!row) return res.status(404).render('errors/404', { title: 'Not found' });
    res.render('assignments/edit', { title: 'Correct assignment', row });
  } catch (error) {
    next(error);
  }
});

router.post('/assignments/:id/edit', requireAuth, requirePermission('ASSIGNMENT_EDIT'), async (req, res, next) => {
  try {
    await inventory.editAssignment(
      req.params.id,
      req.body.quantity,
      req.body.remarks,
      req.body.correction_reason,
      req.session.user
    );
    setFlash(req, 'Assignment corrected. Inventory balance and audit history were updated.');
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      res.redirect('/assignments');
    });
  } catch (error) {
    const messages = {
      NOT_FOUND: 'Assignment not found.',
      INVALID_QUANTITY: 'Enter a valid quantity. Chemical packages and count-based stock must be whole numbers.',
      INVALID_REMARKS: 'Remarks must be 500 characters or fewer.',
      INVALID_CORRECTION_REASON: 'Enter a correction reason of 500 characters or fewer.',
      INSUFFICIENT: 'The correction would make available inventory negative.',
      INVENTORY_STATUS_BLOCKS_CORRECTION: 'This inventory item is expired or not in a correctable status.'
    };
    if (messages[error.message]) {
      setFlash(req, messages[error.message], 'error');
      return res.redirect(`/assignments/${req.params.id}/edit`);
    }
    next(error);
  }
});

// User and audit administration remain administrator-only.
router.get('/users', requireAuth, requireAdmin, requirePermission('USERS_VIEW'), async (req, res, next) => {
  try {
    res.render('users/index', { title: 'Inventory Team', rows: await users.list(req.session.user) });
  } catch (error) {
    next(error);
  }
});

router.get('/users/new', requireAuth, requireAdmin, requirePermission('USERS_MANAGE'), async (req, res, next) => {
  try {
    res.render('users/form', { title: 'Add user', person: null });
  } catch (error) {
    next(error);
  }
});

router.post('/users/new', requireAuth, requireAdmin, requirePermission('USERS_MANAGE'), async (req, res, next) => {
  try {
    await users.create(req.body, req.session.user);
    setFlash(req, 'User created.');
    req.session.flash.toast = true;
    res.redirect('/users');
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      setFlash(req, 'Employee code or email already exists.', 'error');
      return res.redirect('/users/new');
    }
    if (error.message === 'INVALID_USER_FIELDS') {
      setFlash(req, 'Employee code and name cannot be blank, and email must be valid.', 'error');
      return res.redirect('/users/new');
    }
    if (error.message === 'INVENTORY_ROLE_UNAVAILABLE') {
      setFlash(req, 'The employee role is not configured. Contact the administrator.', 'error');
      return res.redirect('/users/new');
    }
    next(error);
  }
});

router.get('/users/:id/edit', requireAuth, requireAdmin, requirePermission('USERS_MANAGE'), async (req, res, next) => {
  try {
    const [rows] = await db.query(`
      SELECT u.*,r.name AS role_name
      FROM users u JOIN roles r ON r.id=u.role_id
      WHERE u.id=?
    `, [req.params.id]);
    if (!rows.length) return res.status(404).render('errors/404', { title: 'Not found' });
    const [permissions] = await db.query(`
      SELECT p.code
      FROM permissions p
      JOIN user_permissions up ON up.permission_id=p.id
      WHERE up.user_id=?
    `, [req.params.id]);
    res.render('users/form', {
      title: 'Edit user',
      person: {
        ...rows[0],
        permissions: permissions.map(row => row.code)
      }
    });
  } catch (error) {
    next(error);
  }
});

router.post('/users/:id/edit', requireAuth, requireAdmin, requirePermission('USERS_MANAGE'), async (req, res, next) => {
  try {
    await users.update(req.params.id, req.body, req.session.user);
    setFlash(req, 'User updated.');
    res.redirect('/users');
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      setFlash(req, 'Employee code or email already exists.', 'error');
      return res.redirect(`/users/${req.params.id}/edit`);
    }
    if (error.message === 'INVALID_USER_FIELDS') {
      setFlash(req, 'Employee code and name cannot be blank, and email must be valid.', 'error');
      return res.redirect(`/users/${req.params.id}/edit`);
    }
    if (error.message === 'LAST_ACTIVE_ADMIN') {
      setFlash(req, 'You cannot deactivate the last active administrator. Activate another administrator first.', 'error');
      return res.redirect(`/users/${req.params.id}/edit`);
    }
    next(error);
  }
});

router.post('/users/:id/delete', requireAuth, requireAdmin, requirePermission('USERS_MANAGE'), async (req, res, next) => {
  try {
    await users.remove(req.params.id, req.session.user);
    setFlash(req, 'User permanently deleted. Existing activity history has been kept without linking it to the deleted account.');
    res.redirect('/users');
  } catch (error) {
    const messages = {
      NOT_FOUND: 'User not found.',
      CANNOT_DELETE_SELF: 'You cannot delete your own account.',
      LAST_ACTIVE_ADMIN: 'The last active administrator cannot be deleted.'
    };
    if (messages[error.message]) {
      setFlash(req, messages[error.message], 'error');
      return res.redirect('/users');
    }
    next(error);
  }
});

router.get('/audit', requireAuth, requireAdmin, requirePermission('AUDIT_VIEW'), (req, res) => {
  res.redirect('/activity-history');
});

module.exports = router;
