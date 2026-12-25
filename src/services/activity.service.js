const db = require('../config/db');

const ACTIVITY_SQL = `
  SELECT
    'inventory' AS source,
    t.id,
    t.inventory_id AS inventory_id,
    t.created_at,
    'Inventory' AS category,
    t.action,
    CASE t.action
      WHEN 'ADD' THEN 'Stock added'
      WHEN 'ASSIGN' THEN 'Stock assigned'
      WHEN 'CONSUME' THEN 'Stock consumed'
      WHEN 'RETURN' THEN 'Stock returned'
      WHEN 'ADJUST' THEN 'Stock adjusted'
      WHEN 'DISPOSE' THEN 'Stock disposed'
      WHEN 'UPDATE' THEN 'Inventory item updated'
      WHEN 'STATUS_CHANGE' THEN 'Inventory status changed'
      WHEN 'RETIRE' THEN 'Inventory item retired'
      ELSE 'Inventory activity'
    END AS activity,
    i.name AS record_name,
    CASE
      WHEN i.chemical_form IS NOT NULL AND i.packaging_type IS NOT NULL
        AND t.action='ADD'
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(t.details,'$.package_count')) AS DECIMAL(12,3))>0
      THEN CAST(JSON_UNQUOTE(JSON_EXTRACT(t.details,'$.package_count')) AS DECIMAL(12,3))
      WHEN i.chemical_form IS NOT NULL AND i.packaging_type IS NOT NULL
        AND i.container_capacity>0
      THEN CAST(ROUND(t.quantity/i.container_capacity,3) AS DECIMAL(12,3))
      ELSE t.quantity
    END AS quantity,
    CASE
      WHEN i.chemical_form IS NOT NULL AND i.packaging_type IS NOT NULL THEN i.packaging_type
      ELSE t.unit
    END AS unit,
    CASE WHEN i.chemical_form IS NOT NULL AND i.packaging_type IS NOT NULL
      THEN i.container_capacity END AS container_capacity,
    CASE WHEN i.chemical_form IS NOT NULL AND i.packaging_type IS NOT NULL
      THEN i.container_unit END AS container_unit,
    COALESCE(e.name, affected_user.name) AS affected_user,
    COALESCE(actor.name, 'Deleted user') AS actor_name,
    t.details,
    CONCAT_WS(' ', i.name, i.asset_code, i.batch_number, i.vendor_name, chemical.name, vendor.name,
      CAST(t.details AS CHAR)) AS search_text
  FROM inventory_transactions t
  JOIN inventory_items i ON i.id=t.inventory_id
  LEFT JOIN users actor ON actor.id=t.actor_id
  LEFT JOIN users affected_user ON affected_user.id=t.user_id
  LEFT JOIN employees e ON e.id=t.employee_id
  LEFT JOIN chemical_master chemical ON chemical.id=i.chemical_id
  LEFT JOIN vendor_master vendor ON vendor.id=i.vendor_id

  UNION ALL

  SELECT
    'audit' AS source,
    a.id,
    audit_inventory.id AS inventory_id,
    a.created_at,
    CASE
      WHEN LEFT(UPPER(a.action),10)='INVENTORY_' THEN 'Inventory'
      WHEN UPPER(a.action) REGEXP '(^|_)(LOGIN|LOGOUT|AUTH|SECURITY|PASSWORD|SESSION|FAILED)(_|$)'
        OR LOWER(a.entity_type) IN ('security','system','authentication')
      THEN 'System'
      ELSE 'Administrative'
    END AS category,
    a.action,
    REPLACE(CONCAT(UPPER(SUBSTRING(a.action,1,1)), LOWER(SUBSTRING(a.action,2))), '_', ' ') AS activity,
    COALESCE(entity_user.name, JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.name')),
      chemical.name, vendor.name, employee.name, audit_inventory.name,
      JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.username')), a.entity_type) AS record_name,
    CASE
      WHEN audit_inventory.chemical_form IS NOT NULL
        AND audit_inventory.packaging_type IS NOT NULL
        AND a.action='INVENTORY_RESTOCKED'
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.package_count')) AS DECIMAL(12,3))>0
      THEN CAST(JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.package_count')) AS DECIMAL(12,3))
      WHEN audit_inventory.chemical_form IS NOT NULL
        AND audit_inventory.packaging_type IS NOT NULL
        AND audit_inventory.container_capacity>0
        AND a.action IN (
          'INVENTORY_ASSIGNED','INVENTORY_CONSUMED','INVENTORY_RETURNED',
          'INVENTORY_ADJUSTED','INVENTORY_DISPOSED'
        )
      THEN CAST(ROUND(
        CAST(JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.quantity')) AS DECIMAL(12,3))
        /audit_inventory.container_capacity,
        3
      ) AS DECIMAL(12,3))
      WHEN a.action IN (
        'INVENTORY_RESTOCKED','INVENTORY_ADJUSTED','INVENTORY_DISPOSED',
        'INVENTORY_ASSIGNED','INVENTORY_CONSUMED','INVENTORY_RETURNED'
      ) THEN CAST(JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.quantity')) AS DECIMAL(12,3))
    END AS quantity,
    CASE
      WHEN audit_inventory.chemical_form IS NOT NULL
        AND audit_inventory.packaging_type IS NOT NULL
        AND a.action IN (
          'INVENTORY_RESTOCKED','INVENTORY_ADJUSTED','INVENTORY_DISPOSED',
          'INVENTORY_ASSIGNED','INVENTORY_CONSUMED','INVENTORY_RETURNED'
        )
      THEN audit_inventory.packaging_type
      WHEN a.action IN (
        'INVENTORY_RESTOCKED','INVENTORY_ADJUSTED','INVENTORY_DISPOSED',
        'INVENTORY_ASSIGNED','INVENTORY_CONSUMED','INVENTORY_RETURNED'
      ) THEN JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.unit'))
    END AS unit,
    CASE WHEN audit_inventory.chemical_form IS NOT NULL AND audit_inventory.packaging_type IS NOT NULL
      THEN audit_inventory.container_capacity END AS container_capacity,
    CASE WHEN audit_inventory.chemical_form IS NOT NULL AND audit_inventory.packaging_type IS NOT NULL
      THEN audit_inventory.container_unit END AS container_unit,
    CASE WHEN a.entity_type IN ('users','employees') THEN COALESCE(
      entity_user.name, employee.name, JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.name'))
    ) END AS affected_user,
    COALESCE(actor.name, IF(a.action='FAILED_LOGIN','Unknown user','Deleted user')) AS actor_name,
    a.details,
    CONCAT_WS(' ', entity_user.name, JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.name')),
      chemical.name, vendor.name, employee.name,
      audit_inventory.name, audit_inventory.asset_code, CAST(a.details AS CHAR)) AS search_text
  FROM audit_logs a
  LEFT JOIN users actor ON actor.id=a.actor_id
  LEFT JOIN users entity_user ON a.entity_type='users' AND entity_user.id=CAST(a.entity_id AS UNSIGNED)
  LEFT JOIN chemical_master chemical ON a.entity_type='chemical_master' AND chemical.id=CAST(a.entity_id AS UNSIGNED)
  LEFT JOIN vendor_master vendor ON a.entity_type='vendor_master' AND vendor.id=CAST(a.entity_id AS UNSIGNED)
  LEFT JOIN employees employee ON a.entity_type='employees' AND employee.id=CAST(a.entity_id AS UNSIGNED)
  LEFT JOIN inventory_items audit_inventory
    ON a.entity_type='inventory_items' AND audit_inventory.id=CAST(a.entity_id AS UNSIGNED)
`;

const ALLOWED_CATEGORIES = new Set(['Inventory', 'Administrative', 'System']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_SIZE = 25;

function validDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeFilters(query) {
  const view = query.view === 'audit' ? 'audit' : 'history';
  const filters = {
    view,
    q: String(query.q || '').trim().slice(0, 120),
    category: (view === 'audit'
      ? ALLOWED_CATEGORIES.has(query.category)
      : query.category === 'Inventory') ? query.category : '',
    action: String(query.action || '').trim().slice(0, 100),
    actor: String(query.actor || '').trim().slice(0, 150),
    inventory_id: '',
    from: String(query.from || '').trim(),
    to: String(query.to || '').trim(),
    page: 1
  };
  const errors = [];
  const rawInventoryId = String(query.inventory_id || '').trim();
  if (rawInventoryId) {
    if (/^[1-9]\d*$/.test(rawInventoryId) && Number.isSafeInteger(Number(rawInventoryId))) {
      filters.inventory_id = Number(rawInventoryId);
    } else {
      filters.inventory_id = 0;
      errors.push('The inventory record filter is invalid.');
    }
  }

  if (filters.from && !validDate(filters.from)) {
    errors.push('Enter a valid start date.');
    filters.from = '';
  }
  if (filters.to && !validDate(filters.to)) {
    errors.push('Enter a valid end date.');
    filters.to = '';
  }
  if (filters.from && filters.to && filters.from > filters.to) {
    errors.push('The start date must be on or before the end date.');
    filters.from = '';
    filters.to = '';
  }

  const page = Number.parseInt(String(query.page || '1'), 10);
  if (Number.isSafeInteger(page) && page > 0) filters.page = Math.min(page, 1000000);
  return { filters, errors };
}

function whereFor(filters, includeSearch = true) {
  const conditions = ['activity.source=?'];
  const params = [filters.view === 'audit' ? 'audit' : 'inventory'];
  if (filters.category) {
    conditions.push('activity.category=?');
    params.push(filters.category);
  }
  if (filters.action) {
    conditions.push('activity.action=?');
    params.push(filters.action);
  }
  if (filters.actor) {
    conditions.push('activity.actor_name=?');
    params.push(filters.actor);
  }
  if (filters.inventory_id !== '') {
    conditions.push('activity.inventory_id=?');
    params.push(filters.inventory_id);
  }
  if (filters.from) {
    conditions.push('activity.created_at>=?');
    params.push(`${filters.from} 00:00:00`);
  }
  if (filters.to) {
    conditions.push('activity.created_at<=?');
    params.push(`${filters.to} 23:59:59`);
  }
  if (includeSearch && filters.q) {
    const pattern = `%${filters.q}%`;
    conditions.push(`CONCAT_WS(' ',
      activity.record_name, activity.action,
      activity.activity, activity.actor_name, activity.affected_user,
      activity.search_text
    ) LIKE ?`);
    params.push(pattern);
  }
  return {
    sql: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '',
    params
  };
}

async function list(rawQuery) {
  const { filters, errors } = normalizeFilters(rawQuery);
  const allWhere = whereFor(filters);
  const source = filters.view === 'audit' ? 'audit' : 'inventory';

  const [countRows] = await db.query(`
    SELECT COUNT(*) AS total
    FROM (${ACTIVITY_SQL}) activity
    ${allWhere.sql}
  `, allWhere.params);

  const total = Number(countRows[0].total);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  filters.page = Math.min(filters.page, pageCount);
  const offset = (filters.page - 1) * PAGE_SIZE;

  const [rows] = await db.query(`
    SELECT activity.*
    FROM (${ACTIVITY_SQL}) activity
    ${allWhere.sql}
    ORDER BY activity.created_at DESC, activity.source, activity.id DESC
    LIMIT ? OFFSET ?
  `, [...allWhere.params, PAGE_SIZE, offset]);

  const [actions] = await db.query(`
    SELECT DISTINCT activity.action, activity.activity
    FROM (${ACTIVITY_SQL}) activity
    WHERE activity.source=?
    ORDER BY activity.activity
  `, [source]);
  const [actors] = await db.query(`
    SELECT DISTINCT activity.actor_name
    FROM (${ACTIVITY_SQL}) activity
    WHERE activity.source=?
    ORDER BY activity.actor_name
  `, [source]);

  return {
    filters,
    errors,
    rows,
    total,
    pageCount,
    pageSize: PAGE_SIZE,
    actions,
    actors: actors.map(row => row.actor_name)
  };
}

module.exports = { list, normalizeFilters };
