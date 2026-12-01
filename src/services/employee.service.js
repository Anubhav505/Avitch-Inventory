const db = require('../config/db');
const { audit } = require('./audit.service');

async function listActive() {
  const [rows] = await db.query(`
    SELECT id,employee_code,name,status
    FROM employees
    WHERE status='ACTIVE'
    ORDER BY name
  `);
  return rows;
}

async function listAll() {
  const [rows] = await db.query(`
    SELECT e.id,e.employee_code,e.name,e.status,e.created_at,
           COUNT(a.id) AS assignment_count
    FROM employees e
    LEFT JOIN inventory_assignments a ON a.employee_id=e.id
    GROUP BY e.id,e.employee_code,e.name,e.status,e.created_at
    ORDER BY e.status='ACTIVE' DESC,e.name
  `);
  return rows;
}

async function get(id) {
  const [rows] = await db.query(`
    SELECT id,employee_code,name,status
    FROM employees
    WHERE id=?
    LIMIT 1
  `, [id]);
  return rows[0] || null;
}

async function create(data, actor) {
  const employeeCode = String(data.employee_code || '').trim();
  const name = String(data.name || '').trim();
  if (!employeeCode || !name) throw new Error('EMPLOYEE_FIELDS_REQUIRED');

  const [result] = await db.query(`
    INSERT INTO employees(employee_code,name,status)
    VALUES(?,?,'ACTIVE')
  `, [employeeCode, name]);

  await audit(actor.id, 'EMPLOYEE_CREATED', 'employees', result.insertId, {
    employee_code: employeeCode
  }, actor.ip);
}

async function update(id, data, actor) {
  const employeeCode = String(data.employee_code || '').trim();
  const name = String(data.name || '').trim();
  if (!employeeCode || !name) throw new Error('EMPLOYEE_FIELDS_REQUIRED');

  const existing = await get(id);
  if (!existing) throw new Error('NOT_FOUND');

  await db.query(`
    UPDATE employees
    SET employee_code=?,name=?
    WHERE id=?
  `, [employeeCode, name, id]);

  await audit(actor.id, 'EMPLOYEE_UPDATED', 'employees', id, {
    previous_employee_code: existing.employee_code,
    employee_code: employeeCode,
    previous_name: existing.name,
    name
  }, actor.ip);
}

async function setStatus(id, status, actor) {
  if (!['ACTIVE', 'INACTIVE'].includes(status)) throw new Error('INVALID_EMPLOYEE_STATUS');
  const existing = await get(id);
  if (!existing) throw new Error('NOT_FOUND');
  if (existing.status === status) return;

  await db.query('UPDATE employees SET status=? WHERE id=?', [status, id]);
  await audit(
    actor.id,
    status === 'ACTIVE' ? 'EMPLOYEE_REACTIVATED' : 'EMPLOYEE_DEACTIVATED',
    'employees',
    id,
    { employee_code: existing.employee_code },
    actor.ip
  );
}

async function remove(id, actor) {
  const existing = await get(id);
  if (!existing) throw new Error('NOT_FOUND');

  const [assignments] = await db.query(
    'SELECT COUNT(*) AS assignment_count FROM inventory_assignments WHERE employee_id=?',
    [id]
  );
  if (Number(assignments[0].assignment_count) > 0) throw new Error('EMPLOYEE_HAS_ASSIGNMENTS');

  await db.query('DELETE FROM employees WHERE id=?', [id]);
  await audit(actor.id, 'EMPLOYEE_DELETED', 'employees', id, {
    employee_code: existing.employee_code,
    name: existing.name
  }, actor.ip);
}

module.exports = { listActive, listAll, get, create, update, setStatus, remove };