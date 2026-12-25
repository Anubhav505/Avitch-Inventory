const db = require('../config/db');
const { audit } = require('./audit.service');
const { randomUUID } = require('crypto');
const MAX_QUANTITY = 999999999.999;
const DEFAULT_MINIMUM_STOCK = 15;
const COUNTABLE_STOCK_UNITS = new Set([
  'piece', 'pieces', 'pc', 'pcs', 'unit', 'units', 'item', 'items', 'ea',
  'each', 'container', 'containers', 'pallet', 'pallets', 'roll', 'rolls',
  'sheet', 'sheets', 'tablet', 'tablets', 'capsule', 'capsules', 'syringe',
  'syringes', 'bottle', 'bottles',
  'box', 'boxes', 'pair', 'pairs', 'pack', 'packs', 'package', 'packages',
  'case', 'cases', 'carton', 'cartons', 'tray', 'trays', 'bag', 'bags',
  'drum', 'drums', 'jar', 'jars', 'can', 'cans', 'tin', 'tins', 'pouch',
  'pouches', 'sachet', 'sachets', 'packet', 'packets', 'vial', 'vials',
  'ampoule', 'ampoules', 'tube', 'tubes', 'kit', 'kits', 'set', 'sets'
]);

const UNIT_ALIASES = {
  L: 'L', l: 'L', LITER: 'L', Liter: 'L',
  ML: 'ml', ml: 'ml', milliliter: 'ml',
  KG: 'kg', kg: 'kg', Kg: 'kg', kilogram: 'kg',
  G: 'g', g: 'g', Gram: 'g', gram: 'g',
  MG: 'mg', mg: 'mg', milligram: 'mg'
};

const LIQUID_UNITS = new Set(['L', 'ml']);
const POWDER_UNITS = new Set(['kg', 'g', 'mg']);
const MASS_CHEMICAL_TYPES = new Set(['POWDER', 'PALLETS', 'GRANULES']);

function normalizeUnit(unit) {
  return UNIT_ALIASES[String(unit || '').trim()] || null;
}

function requiresWholeQuantity(itemType, unit) {
  return itemType === 'ASSET' ||
    COUNTABLE_STOCK_UNITS.has(String(unit || '').trim().toLowerCase());
}

function allowedUnitsFor(form) {
  return form === 'LIQUID'
    ? ['L', 'ml']
    : MASS_CHEMICAL_TYPES.has(form)
      ? ['kg', 'g', 'mg']
      : [];
}

function toBaseUnit(quantity, unit) {
  const normalized = normalizeUnit(unit);
  const value = Number(quantity);
  if (!Number.isFinite(value) || value < 0) throw new Error('INVALID_QUANTITY');
  if (LIQUID_UNITS.has(normalized)) return normalized === 'L' ? value * 1000 : value;
  if (POWDER_UNITS.has(normalized)) {
    if (normalized === 'kg') return value * 1000000;
    if (normalized === 'g') return value * 1000;
    return value;
  }
  throw new Error('INVALID_UNIT');
}

function formatBaseQuantity(base, form) {
  if (form === 'LIQUID') {
    const liters = base / 1000;
    return `${Number(liters.toFixed(3)).toLocaleString()} L`;
  }
  if (base >= 1000000) return `${Number((base / 1000000).toFixed(3)).toLocaleString()} KG`;
  if (base >= 1000) return `${Number((base / 1000).toFixed(3)).toLocaleString()} G`;
  return `${Number(base.toFixed(3)).toLocaleString()} MG`;
}

function pluralPackagingType(packagingType) {
  const label = String(packagingType || 'package').toLowerCase();
  return label === 'box' ? 'boxes' : `${label}s`;
}

function normalizeQuantity(value) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) {
    throw new Error('INVALID_QUANTITY');
  }
  return quantity;
}

function normalizeChemicalUnitPrice(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(raw)) throw new Error('INVALID_CHEMICAL_PRICE');
  const price = Number(raw);
  if (!Number.isFinite(price) || price > 9999999999.99) throw new Error('INVALID_CHEMICAL_PRICE');
  return price;
}

function normalizeChemicalDiscount(value) {
  const raw = String(value ?? '0').trim();
  if (!raw) return 0;
  if (!/^(?:\d{1,3})(?:\.\d{1,2})?$/.test(raw)) throw new Error('INVALID_CHEMICAL_PRICE');
  const discount = Number(raw);
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
    throw new Error('INVALID_CHEMICAL_PRICE');
  }
  return discount;
}

function chemicalDetails(data, chemicalName, existingPackageUnit) {
  const form = String(data.chemical_form || '').toUpperCase();
  if (!form) return null;
  if (!['LIQUID', ...MASS_CHEMICAL_TYPES].includes(form)) throw new Error('INVALID_CHEMICAL');

  const packageUnit = String(data.packaging_type || data.unit || '').trim();
  const validPackageUnits = [
    'Piece', 'Bottle', 'Box', 'Pair', 'Pack', 'Package', 'Case', 'Carton', 'Tray',
    'Bag', 'Drum', 'Jar', 'Can', 'Tin', 'Pouch', 'Sachet', 'Packet', 'Vial',
    'Ampoule', 'Tube', 'Kit', 'Set'
  ];
  const isUnchangedLegacyUnit = packageUnit === existingPackageUnit &&
    ['Kg', 'Gram', 'Liter', 'ml', 'kg', 'g', 'mg', 'L'].includes(packageUnit);
  const rawCapacity = String(data.container_capacity || '');
  if (!/^\d+(?:\.\d{1,3})?$/.test(rawCapacity)) throw new Error('INVALID_CHEMICAL');
  const capacity = normalizeQuantity(rawCapacity);
  const unit = normalizeUnit(data.container_unit);
  const validUnits = allowedUnitsFor(form);
  const batchNumber = String(data.batch_number || '').trim();
  const expiryDate = String(data.expiry_date || '');
  const parsedExpiry = new Date(`${expiryDate}T00:00:00Z`);
  if (
    (!validPackageUnits.includes(packageUnit) && !isUnchangedLegacyUnit) ||
    !validUnits.includes(unit) ||
    !chemicalName ||
    chemicalName.length > 150 ||
    !batchNumber ||
    batchNumber.length > 100 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) ||
    expiryDate < '1000-01-01' ||
    Number.isNaN(parsedExpiry.getTime()) ||
    parsedExpiry.toISOString().slice(0, 10) !== expiryDate
  ) {
    throw new Error('INVALID_CHEMICAL');
  }

  return {
    form,
    capacity,
    unit,
    packageUnit,
    batchNumber,
    expiryDate
  };
}

async function selectedMaster(conn, table, rawId, required, errorCode) {
  const raw = String(rawId || '');
  if (!raw) {
    if (required) throw new Error(errorCode);
    return null;
  }
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error(errorCode);
  }
  const [rows] = await conn.query(`SELECT id,name FROM ${table} WHERE id=?`, [Number(raw)]);
  if (!rows.length) throw new Error(errorCode);
  return rows[0];
}

async function selectedInventoryMaster(conn, table, rawId) {
  const raw = String(rawId || '');
  if (!raw) return null;
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error('INVALID_ITEM_MASTER');
  }
  const [rows] = await conn.query(
    `SELECT id,name FROM ${table} WHERE id=?`,
    [Number(raw)]
  );
  if (!rows.length) throw new Error('INVALID_ITEM_MASTER');
  return rows[0];
}

function inventoryMasterDetails(data, type) {
  const empty = {
    glassware_type: null,
    capacity: null,
    capacity_unit: null,
    material: null,
    glass_class: null,
    graduation: null,
    equipment_type: null,
    model_number: null,
    technical_specifications: null,
    calibration_required: null,
    calibration_frequency: null,
    warranty_applicable: null
  };
  if (!type) return empty;

  if (type === 'glassware') {
    const glasswareType = String(data.glassware_type || '').trim();
    const rawCapacity = String(data.capacity || '').trim();
    const capacityUnit = String(data.capacity_unit || '');
    const material = String(data.material || '').trim();
    const glassClass = String(data.glass_class || '');
    const graduation = String(data.graduation || '');
    if (
      !glasswareType || glasswareType.length > 100 ||
      !/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(rawCapacity) ||
      Number(rawCapacity) <= 0 || Number(rawCapacity) > MAX_QUANTITY ||
      !['ml', 'L', 'µl'].includes(capacityUnit) ||
      !material || material.length > 100 ||
      !['CLASS_A', 'CLASS_B', 'NOT_APPLICABLE'].includes(glassClass) ||
      !['GRADUATED', 'NON_GRADUATED'].includes(graduation)
    ) {
      throw new Error('INVALID_GLASSWARE_DETAILS');
    }
    return {
      ...empty,
      glassware_type: glasswareType,
      capacity: Number(rawCapacity),
      capacity_unit: capacityUnit,
      material,
      glass_class: glassClass,
      graduation
    };
  }

  if (type === 'equipment') {
    const equipmentType = String(data.equipment_type || '').trim();
    const modelNumber = String(data.model_number || '').trim();
    const technicalSpecifications = String(data.technical_specifications || '').trim();
    const calibrationRequired = String(data.calibration_required ?? '0');
    const calibrationFrequency = String(data.calibration_frequency || '').trim();
    const warrantyApplicable = String(data.warranty_applicable ?? '0');
    if (
      !equipmentType || equipmentType.length > 100 ||
      modelNumber.length > 100 ||
      technicalSpecifications.length > 4000 ||
      !['0', '1'].includes(calibrationRequired) ||
      !['0', '1'].includes(warrantyApplicable) ||
      (calibrationRequired === '1' && (!calibrationFrequency || calibrationFrequency.length > 100))
    ) {
      throw new Error('INVALID_EQUIPMENT_DETAILS');
    }
    return {
      ...empty,
      equipment_type: equipmentType,
      model_number: modelNumber || null,
      technical_specifications: technicalSpecifications || null,
      calibration_required: Number(calibrationRequired),
      calibration_frequency: calibrationRequired === '1' ? calibrationFrequency : null,
      warranty_applicable: Number(warrantyApplicable)
    };
  }

  throw new Error('INVALID_ITEM_MASTER');
}

function normalizeStockQuantity(value, chemical) {
  const quantity = normalizeQuantity(value);
  if (chemical) {
    const raw = String(value).trim();
    if (!/^(?:\d+(?:\.\d{1,6})?|\.\d{1,6})$/.test(raw)) {
      throw new Error('INVALID_QUANTITY');
    }
  }
  return quantity;
}

async function validateReceivedBy(conn, value, user, existingValue = '') {
  const name = String(value || '').trim();
  if (!name) return null;
  if (name === String(existingValue || '').trim()) return name;

  const [rows] = await conn.query(`
    SELECT u.name
    FROM users u
    JOIN roles r ON r.id=u.role_id
    WHERE u.name=? AND u.status='ACTIVE'
      AND (r.name='Inventory User' OR (r.name='Administrator' AND ?=1))
    LIMIT 1
  `, [name, user.role_name === 'Administrator' ? 1 : 0]);
  if (!rows.length) throw new Error('INVALID_RECEIVED_BY');
  return rows[0].name;
}

async function productIdFor(conn, name, itemType, unit, minimumStock) {
  const [result] = await conn.query(`
    INSERT INTO inventory_products(name,item_type,unit,minimum_stock)
    VALUES(?,?,?,?)
    ON DUPLICATE KEY UPDATE minimum_stock=VALUES(minimum_stock),id=LAST_INSERT_ID(id)
  `, [name, itemType, unit, minimumStock]);
  return result.insertId;
}

async function chemicalBillSummaries(chemicalIds) {
  if (!chemicalIds.length) return new Map();
  const placeholders = chemicalIds.map(() => '?').join(',');
  const [rows] = await db.query(`
    SELECT chemical_id,vendor_bill_no,COUNT(*) AS line_count,MIN(received_date) AS first_received_date
    FROM (
      SELECT i.chemical_id,r.vendor_bill_no,r.receipt_date AS received_date
      FROM inventory_stock_receipts r
      JOIN inventory_items i ON i.id=r.inventory_id
      WHERE i.chemical_id IN (${placeholders})
        AND i.chemical_form IS NOT NULL
        AND r.vendor_bill_no IS NOT NULL
      UNION ALL
      SELECT i.chemical_id,i.vendor_bill_no,i.received_date
      FROM inventory_items i
      WHERE i.chemical_id IN (${placeholders})
        AND i.chemical_form IS NOT NULL
        AND i.vendor_bill_no IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM inventory_stock_receipts r WHERE r.inventory_id=i.id
        )
    ) bill_lines
    GROUP BY chemical_id,vendor_bill_no
    ORDER BY vendor_bill_no ASC
  `, [...chemicalIds, ...chemicalIds]);
  const billsByChemical = new Map();
  for (const bill of rows) {
    if (!billsByChemical.has(bill.chemical_id)) billsByChemical.set(bill.chemical_id, []);
    billsByChemical.get(bill.chemical_id).push(bill);
  }
  return billsByChemical;
}

async function list(user, search) {
  let sql = `
    SELECT i.*,p.minimum_stock,
           c.name AS chemical_master_name,v.name AS vendor_master_name,
           gm.name AS glassware_master_name,em.name AS equipment_master_name,
           (
             SELECT COALESCE(SUM(stock.quantity),0)
             FROM inventory_items stock
             WHERE stock.product_id=i.product_id
               AND stock.status='AVAILABLE'
               AND (stock.expiry_date IS NULL OR stock.expiry_date>=CURDATE())
           ) AS product_available_quantity,
           (i.expiry_date IS NOT NULL AND i.expiry_date<CURDATE()) AS expired
    FROM inventory_items i
    JOIN inventory_products p ON p.id=i.product_id
    LEFT JOIN chemical_master c ON c.id=i.chemical_id
    LEFT JOIN vendor_master v ON v.id=i.vendor_id
    LEFT JOIN glassware_master gm ON gm.id=i.glassware_master_id
    LEFT JOIN equipment_instrument_master em ON em.id=i.equipment_master_id
    WHERE 1=1
  `;
  const params = [];

  if (search) {
    sql += ' AND (i.asset_code LIKE ? OR COALESCE(c.name,i.name) LIKE ? OR i.category LIKE ? OR i.serial_number LIKE ? OR i.batch_number LIKE ? OR COALESCE(v.name,i.vendor_name) LIKE ?)';
    const term = `%${String(search).trim()}%`;
    params.push(term, term, term, term, term, term);
  }
  sql += ' ORDER BY COALESCE(c.name,i.name) ASC,i.batch_number ASC,i.updated_at DESC';
  const [rows] = await db.query(sql, params);
  const chemicalGroups = new Map();
  const result = [];
  const chemicalIds = [...new Set(rows.map(row => row.chemical_id).filter(Boolean))];
  const billsByChemical = await chemicalBillSummaries(chemicalIds);
  for (const row of rows) {
    if (!row.chemical_id) {
      result.push(row);
      continue;
    }
    if (!chemicalGroups.has(row.chemical_id)) {
      const copy = {
        ...row,
        bill_count: (billsByChemical.get(row.chemical_id) || []).length,
        aggregate_base: 0,
        package_breakdown_by_key: new Map()
      };
      chemicalGroups.set(row.chemical_id, copy);
    }
    const group = chemicalGroups.get(row.chemical_id);
    const containerCapacity = Number(row.container_capacity);
    const containerUnit = normalizeUnit(row.container_unit) || normalizeUnit(row.unit);
    // Both database values have a three-decimal scale; integer thousandths avoid float drift.
    const packageCount = Number.isFinite(containerCapacity) && containerCapacity > 0
      ? Math.floor(
        Math.round(Number(row.quantity) * 1000) /
        Math.round(containerCapacity * 1000)
      )
      : Number(row.package_count || 0);
    if (packageCount > 0 && row.packaging_type) {
      const packageKey = JSON.stringify([
        row.packaging_type,
        row.container_capacity,
        containerUnit
      ]);
      if (!group.package_breakdown_by_key.has(packageKey)) {
        group.package_breakdown_by_key.set(packageKey, {
          package_count: 0,
          packaging_singular_label: String(row.packaging_type).toLowerCase(),
          packaging_label: pluralPackagingType(row.packaging_type),
          container_capacity: row.container_capacity,
          container_unit: containerUnit
        });
      }
      group.package_breakdown_by_key.get(packageKey).package_count += packageCount;
    }
    const batchAvailable = Number(row.quantity);
    const batchUnit = containerUnit;
    if (!Number.isFinite(batchAvailable) || batchAvailable < 0) {
      group.stock_unit_warning = true;
    } else if (batchAvailable > 0) {
      if (!batchUnit) group.stock_unit_warning = true;
      else group.aggregate_base += toBaseUnit(batchAvailable, batchUnit);
    }
  }
  for (const group of chemicalGroups.values()) {
    const form = group.chemical_form;
    if (form === 'LIQUID') {
      group.quantity = Number((group.aggregate_base / 1000).toFixed(3));
      group.unit = 'L';
    } else if (MASS_CHEMICAL_TYPES.has(form)) {
      if (group.aggregate_base >= 1000000) {
        group.quantity = Number((group.aggregate_base / 1000000).toFixed(3));
        group.unit = 'KG';
      } else if (group.aggregate_base >= 1000) {
        group.quantity = Number((group.aggregate_base / 1000).toFixed(3));
        group.unit = 'G';
      } else {
        group.quantity = Number(group.aggregate_base.toFixed(3));
        group.unit = 'MG';
      }
    }
    group.name = group.chemical_master_name || group.name;
    group.package_breakdown = [...group.package_breakdown_by_key.values()];
    delete group.package_breakdown_by_key;
    const packageTypes = new Map();
    const packageSizes = new Map();
    let allPackagesHaveSize = group.package_breakdown.length > 0;
    for (const pack of group.package_breakdown) {
      const currentType = packageTypes.get(pack.packaging_label) || {
        package_count: 0,
        packaging_singular_label: pack.packaging_singular_label,
        packaging_label: pack.packaging_label
      };
      currentType.package_count += pack.package_count;
      packageTypes.set(pack.packaging_label, currentType);

      if (!pack.container_capacity || !pack.container_unit) {
        allPackagesHaveSize = false;
        continue;
      }
      packageSizes.set(JSON.stringify([pack.container_capacity, pack.container_unit]), pack);
    }
    group.package_type_summary = [...packageTypes.values()];
    group.has_uniform_package_size = allPackagesHaveSize && packageSizes.size === 1;
    if (group.has_uniform_package_size) {
      const [commonPackage] = packageSizes.values();
      group.common_package_capacity = commonPackage.container_capacity;
      group.common_package_unit = commonPackage.container_unit;
    }
    group.total_stock_quantity = Number(group.aggregate_base.toFixed(3));
    group.total_stock_unit = form === 'LIQUID' ? 'ml' : 'mg';
    result.push(group);
  }
  return result;
}

async function assignableItems() {
  const [rows] = await db.query(`
    SELECT i.id,COALESCE(c.name,gm.name,em.name,i.name) AS name,
           i.asset_code,i.serial_number,i.quantity,
           CASE WHEN i.chemical_form IS NOT NULL
             THEN COALESCE(FLOOR(i.quantity/NULLIF(i.container_capacity,0)),0)
             ELSE i.quantity
           END AS assignable_quantity,
           i.unit,i.item_type,i.chemical_form,
           i.batch_number,i.container_capacity,i.container_unit,i.packaging_type,i.category,
           i.glassware_master_id,i.glassware_type,i.capacity,i.capacity_unit,i.material,
           i.equipment_master_id,i.equipment_type,i.model_number,
           COALESCE(v.name,i.vendor_name) AS vendor_name
    FROM inventory_items i
    LEFT JOIN chemical_master c ON c.id=i.chemical_id
    LEFT JOIN glassware_master gm ON gm.id=i.glassware_master_id
    LEFT JOIN equipment_instrument_master em ON em.id=i.equipment_master_id
    LEFT JOIN vendor_master v ON v.id=i.vendor_id
    WHERE i.status='AVAILABLE'
      AND i.quantity>0
      AND (i.expiry_date IS NULL OR i.expiry_date>=CURDATE())
    ORDER BY COALESCE(c.name,i.name),i.batch_number,i.serial_number,i.id
  `);
  return rows.map(item => ({
    ...item,
    whole_quantity: requiresWholeQuantity(item.item_type, item.unit)
  }));
}

async function get(id) {
  const [rows] = await db.query(`
    SELECT i.*,p.name AS product_name,p.item_type AS product_item_type,p.unit AS product_unit,p.minimum_stock,
           c.id AS chemical_master_id,c.name AS chemical_master_name,v.id AS vendor_master_id,
           v.name AS vendor_master_name,gm.name AS glassware_master_name,
           em.name AS equipment_master_name
    FROM inventory_items i
    JOIN inventory_products p ON p.id=i.product_id
    LEFT JOIN chemical_master c ON c.id=i.chemical_id
    LEFT JOIN vendor_master v ON v.id=i.vendor_id
    LEFT JOIN glassware_master gm ON gm.id=i.glassware_master_id
    LEFT JOIN equipment_instrument_master em ON em.id=i.equipment_master_id
    WHERE i.id=?
  `, [id]);
  return rows[0] || null;
}

async function chemicalBills(rawChemicalId) {
  const rawId = String(rawChemicalId || '');
  if (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(Number(rawId))) {
    throw new Error('NOT_FOUND');
  }
  const chemicalId = Number(rawId);
  const [chemicals] = await db.query(
    'SELECT id,name,chemical_type FROM chemical_master WHERE id=?',
    [chemicalId]
  );
  if (!chemicals.length) throw new Error('NOT_FOUND');

  const billsByChemical = await chemicalBillSummaries([chemicalId]);
  return {
    chemical: chemicals[0],
    bills: billsByChemical.get(chemicalId) || []
  };
}

async function billRecords(search) {
  const params = [];
  let filter = '';
  if (search) {
    filter = ' WHERE vendor_bill_no LIKE ?';
    params.push(`%${search}%`);
  }

  const [rows] = await db.query(`
    SELECT vendor_bill_no,COUNT(DISTINCT name) AS chemical_count,
           MIN(received_date) AS first_received_date,
           COALESCE(SUM(total_amount),0) AS total_amount
    FROM (
      SELECT r.vendor_bill_no,COALESCE(c.name,i.name) AS name,r.receipt_date AS received_date,
             r.total_amount
      FROM inventory_stock_receipts r
      JOIN inventory_items i ON i.id=r.inventory_id
      LEFT JOIN chemical_master c ON c.id=i.chemical_id
      WHERE i.chemical_form IS NOT NULL AND r.vendor_bill_no IS NOT NULL
      UNION ALL
      SELECT i.vendor_bill_no,COALESCE(c.name,i.name) AS name,i.received_date,
             NULL AS total_amount
      FROM inventory_items i
      LEFT JOIN chemical_master c ON c.id=i.chemical_id
      WHERE i.chemical_form IS NOT NULL AND i.vendor_bill_no IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM inventory_stock_receipts r WHERE r.inventory_id=i.id
        )
    ) bill_lines
    ${filter}
    GROUP BY vendor_bill_no
    ORDER BY vendor_bill_no ASC
  `, params);
  return rows.map(row => {
    const totalAmount = Number(row.total_amount);
    return {
      ...row,
      total_amount: Number.isFinite(totalAmount) ? totalAmount : 0
    };
  });
}

async function billRecord(billNumber) {
  const bill = String(billNumber || '').trim();
  if (!bill || bill.length > 100) throw new Error('INVALID_BILL');

  const [lines] = await db.query(`
    SELECT r.id AS receipt_id,i.id,COALESCE(c.name,i.name) AS name,i.chemical_form,i.batch_number,
           COALESCE(rv.name,iv.name,i.vendor_name) AS vendor_name,r.vendor_bill_no,
           DATE_FORMAT(COALESCE(r.receipt_date,i.received_date),'%Y-%m-%d') AS received_date,
           COALESCE(r.received_by,i.received_by) AS received_by,
           i.make_grade,i.manufacturer,i.expiry_date,i.location,
           i.unit,r.package_count,r.package_capacity,r.measurement_unit,
           r.packaging_type,r.received_quantity AS quantity_received,
           r.unit_price,r.discount_percentage,r.gst_percentage,r.total_amount
    FROM inventory_stock_receipts r
    JOIN inventory_items i ON i.id=r.inventory_id
    LEFT JOIN chemical_master c ON c.id=i.chemical_id
    LEFT JOIN vendor_master rv ON rv.id=r.vendor_id
    LEFT JOIN vendor_master iv ON iv.id=i.vendor_id
    WHERE i.chemical_form IS NOT NULL
      AND r.vendor_bill_no=?
    UNION ALL
    SELECT NULL AS receipt_id,i.id,COALESCE(c.name,i.name) AS name,i.chemical_form,i.batch_number,
           COALESCE(v.name,i.vendor_name) AS vendor_name,i.vendor_bill_no,
           DATE_FORMAT(i.received_date,'%Y-%m-%d') AS received_date,i.received_by,
           i.make_grade,i.manufacturer,i.expiry_date,i.location,
           i.unit,i.package_count,i.container_capacity,i.container_unit,
           i.packaging_type,COALESCE((
             SELECT SUM(
               CASE
                 WHEN COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.details,'$.restock')),'false')='true' THEN 0
                 ELSE t.quantity
               END
             )
             FROM inventory_transactions t
             WHERE t.inventory_id=i.id AND t.action='ADD'
           ),i.quantity) AS quantity_received,
           NULL AS unit_price,NULL AS discount_percentage,NULL AS gst_percentage,NULL AS total_amount
    FROM inventory_items i
    LEFT JOIN chemical_master c ON c.id=i.chemical_id
    LEFT JOIN vendor_master v ON v.id=i.vendor_id
    WHERE i.chemical_form IS NOT NULL
      AND i.vendor_bill_no=?
      AND NOT EXISTS (
        SELECT 1 FROM inventory_stock_receipts r WHERE r.inventory_id=i.id
      )
    ORDER BY name ASC,package_capacity ASC,measurement_unit ASC,id ASC
  `, [bill, bill]);
  if (!lines.length) return null;

  return {
    bill_number: bill,
    total_amount: lines.reduce((total, line) => {
      const amount = line.total_amount == null ? 0 : Number(line.total_amount);
      return total + (Number.isFinite(amount) ? Math.round(amount * 100) : 0);
    }, 0) / 100,
    lines: lines.map(line => {
      const stockUnit = normalizeUnit(line.unit);
      const containerUnit = normalizeUnit(line.measurement_unit);
      const containerCapacity = Number(line.package_capacity);
      const receivedBaseQuantity = stockUnit
        ? toBaseUnit(line.quantity_received, stockUnit)
        : null;
      const packageCapacityBase = containerUnit && containerCapacity > 0
        ? toBaseUnit(containerCapacity, containerUnit)
        : null;
      const packageCount = line.receipt_id === null
        ? receivedBaseQuantity !== null && packageCapacityBase
          ? Number((receivedBaseQuantity / packageCapacityBase).toFixed(3))
          : null
        : Number(line.package_count);
      const packagingType = String(line.packaging_type || 'package').trim().toLowerCase();
      return {
        ...line,
        package_size_display: packageCapacityBase
          ? `${containerCapacity.toLocaleString()} ${containerUnit} per ${packagingType}`
          : '—',
        quantity_received_display: packageCount === null
          ? '—'
          : `${packageCount.toLocaleString()} ${packageCount === 1 ? packagingType : pluralPackagingType(packagingType)}`,
        total_received_display: receivedBaseQuantity === null
          ? `${Number(line.quantity_received).toLocaleString()} ${line.unit || ''}`.trim()
          : formatBaseQuantity(receivedBaseQuantity, line.chemical_form)
      };
    })
  };
}

async function create(data, user) {
  const conn = await db.getConnection();
  let inventoryId;
  let assetCode;
  let packageCount = null;
  let receiptId = null;
  let auditQuantity;
  let auditUnit;
  let addedToExistingLine = false;
  try {
    await conn.beginTransaction();
    const form = String(data.chemical_form || '').toUpperCase();
    let chemicalMaster = null;
    if (form) {
      if (!data.chemical_id) throw new Error('INVALID_CHEMICAL_MASTER');
      chemicalMaster = await selectedMaster(conn, 'chemical_master', data.chemical_id, true, 'INVALID_CHEMICAL_MASTER');
      const [masterRows] = await conn.query(
        'SELECT id,name,chemical_type FROM chemical_master WHERE id=? FOR UPDATE',
        [chemicalMaster.id]
      );
      chemicalMaster = masterRows[0];
      if (!chemicalMaster?.chemical_type) {
        await conn.query(
          'UPDATE chemical_master SET chemical_type=? WHERE id=?',
          [form, chemicalMaster.id]
        );
        chemicalMaster.chemical_type = form;
      }
      if (chemicalMaster.chemical_type !== form) throw new Error('CHEMICAL_TYPE_MISMATCH');
    }
    if (chemicalMaster && (data.glassware_master_id || data.equipment_master_id)) {
      throw new Error('INVALID_ITEM_MASTER');
    }
    if (data.glassware_master_id && data.equipment_master_id) {
      throw new Error('INVALID_ITEM_MASTER');
    }
    const glasswareMaster = await selectedInventoryMaster(conn, 'glassware_master', data.glassware_master_id);
    const equipmentMaster = await selectedInventoryMaster(
      conn,
      'equipment_instrument_master',
      data.equipment_master_id
    );
    const inventoryMaster = glasswareMaster || equipmentMaster;
    const vendorMaster = await selectedMaster(conn, 'vendor_master', data.vendor_id, false, 'INVALID_VENDOR_MASTER');
    const chemical = chemicalDetails(data, chemicalMaster?.name);
    if (chemical && inventoryMaster) throw new Error('INVALID_ITEM_MASTER');
    const manufacturer = String(data.manufacturer || '').trim() || null;
    const location = String(data.location || '').trim() || null;
    const packageCountRaw = String(data.package_count ?? data.quantity ?? '').trim();
    const quantityPerPackage = chemical ? chemical.capacity : null;
    const unitPrice = chemical ? normalizeChemicalUnitPrice(data.unit_price) : null;
    const discountPercentage = chemical ? normalizeChemicalDiscount(data.discount_percentage) : null;
    const gstPercentage = chemical ? Number(data.gst_percentage) : null;
    if (chemical && ![0, 5, 12, 18, 28].includes(gstPercentage)) {
      throw new Error('INVALID_CHEMICAL_PRICE');
    }
    let totalAmount = null;
    let quantity;
    let existingChemicalLine = null;
    let chemicalBatchNumber = chemical?.batchNumber || null;
    if (chemical) {
      packageCount = normalizeStockQuantity(packageCountRaw, true);
      if (!Number.isInteger(packageCount)) throw new Error('INVALID_QUANTITY');
      const unitPriceCents = Math.round(unitPrice * 100);
      const discountedUnitCents = Math.round(unitPriceCents * (100 - discountPercentage) / 100);
      const subtotalCents = discountedUnitCents * packageCount;
      const gstCents = Math.round(subtotalCents * gstPercentage / 100);
      if (
        !Number.isSafeInteger(subtotalCents) || !Number.isSafeInteger(gstCents) ||
        subtotalCents + gstCents > 99999999999999
      ) {
        throw new Error('INVALID_CHEMICAL_PRICE');
      }
      totalAmount = (subtotalCents + gstCents) / 100;
      quantity = Number((packageCount * quantityPerPackage).toFixed(3));
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) throw new Error('INVALID_QUANTITY');
      const [batchLines] = await conn.query(`
        SELECT id,asset_code,quantity,package_count,status,chemical_form,batch_number,
               container_capacity,container_unit,packaging_type,location,manufacturer,
               DATE_FORMAT(expiry_date,'%Y-%m-%d') AS expiry_date
        FROM inventory_items
        WHERE chemical_id=? AND batch_number=?
        ORDER BY id ASC
        FOR UPDATE
      `,
        [chemicalMaster.id, chemical.batchNumber]
      );
      if (batchLines.length) chemicalBatchNumber = batchLines[0].batch_number;
      if (batchLines.some(line =>
        line.chemical_form !== chemical.form ||
        line.expiry_date !== chemical.expiryDate ||
        (
          String(line.manufacturer || '').trim() &&
          String(manufacturer || '').trim() &&
          String(line.manufacturer).trim() !== String(manufacturer).trim()
        )
      )) {
        throw new Error('BATCH_DETAILS_MISMATCH');
      }
      const normalizedLocation = String(location || '').trim().toLowerCase();
      const matchingLines = batchLines.filter(line =>
        Number(line.container_capacity) === chemical.capacity &&
        normalizeUnit(line.container_unit) === chemical.unit &&
        String(line.packaging_type || '') === chemical.packageUnit &&
        String(line.location || '').trim().toLowerCase() === normalizedLocation &&
        ['AVAILABLE', 'ASSIGNED'].includes(line.status)
      );
      if (matchingLines.length > 1) throw new Error('AMBIGUOUS_BATCH_LINE');
      existingChemicalLine = matchingLines[0] || null;
    } else {
      quantity = normalizeStockQuantity(data.quantity, chemical);
    }
    const itemType = chemical || (!inventoryMaster && data.item_type === 'CONSUMABLE') ? 'CONSUMABLE' : 'ASSET';
    const name = chemical
      ? chemicalMaster.name
      : inventoryMaster?.name || String(data.name || '').trim();
    if (!name || name.length > 150) throw new Error('INVALID_ITEM_NAME');
    const minimumStock = DEFAULT_MINIMUM_STOCK;
    const masterDetails = inventoryMasterDetails(
      data,
      glasswareMaster ? 'glassware' : equipmentMaster ? 'equipment' : null
    );
    const receivedDate = String(data.received_date || '').trim();
    const vendorName = vendorMaster?.name || null;
    const vendorBillNo = String(data.vendor_bill_no || '').trim();
    if (chemical && (!vendorBillNo || vendorBillNo.length > 100)) {
      throw new Error('INVALID_BILL_NUMBER');
    }
    const makeGrade = String(data.make_grade || '').trim();
    const receivedBy = await validateReceivedBy(conn, data.received_by, user);
    const stockUnit = chemical ? chemical.unit : String(data.unit || 'Piece').trim() || 'Piece';
    auditQuantity = quantity;
    auditUnit = stockUnit;
    if (!chemical && requiresWholeQuantity(itemType, stockUnit) && !Number.isInteger(quantity)) {
      throw new Error('INVALID_QUANTITY');
    }

    let balanceAfter;
    if (existingChemicalLine) {
      const nextQuantity = Number((Number(existingChemicalLine.quantity) + quantity).toFixed(3));
      const nextPackageCount = Number(existingChemicalLine.package_count || 0) + packageCount;
      if (
        !Number.isFinite(nextQuantity) || nextQuantity > MAX_QUANTITY ||
        !Number.isFinite(nextPackageCount) || nextPackageCount > MAX_QUANTITY
      ) {
        throw new Error('INVALID_QUANTITY');
      }
      await conn.query(`
        UPDATE inventory_items
        SET quantity=?,package_count=?,status='AVAILABLE'
        WHERE id=?
      `, [nextQuantity, nextPackageCount, existingChemicalLine.id]);
      inventoryId = existingChemicalLine.id;
      assetCode = existingChemicalLine.asset_code;
      addedToExistingLine = true;
      balanceAfter = nextQuantity;
    } else {
      const assetPrefix = chemical ? 'CHEM' : glasswareMaster ? 'GLS' : equipmentMaster ? 'EQP' : 'STK';
      assetCode = `${assetPrefix}-${randomUUID().toUpperCase()}`;
      const productId = await productIdFor(conn, name, itemType, stockUnit, minimumStock);
      const [result] = await conn.query(`
        INSERT INTO inventory_items(
          product_id,chemical_id,vendor_id,glassware_master_id,equipment_master_id,asset_code,name,item_type,category,description,serial_number,
          quantity,unit,status,location,batch_number,chemical_batch_key,manufacturer,
          vendor_name,vendor_bill_no,make_grade,received_by,received_date,expiry_date,
          glassware_type,capacity,capacity_unit,material,glass_class,graduation,
          equipment_type,model_number,technical_specifications,calibration_required,calibration_frequency,warranty_applicable,
          chemical_form,container_capacity,container_unit,package_count,packaging_type
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `, [
        productId,
        chemicalMaster?.id || null,
        vendorMaster?.id || null,
        glasswareMaster?.id || null,
        equipmentMaster?.id || null,
        assetCode,
        name,
        itemType,
        data.category || null,
        data.description || null,
        data.serial_number || null,
        quantity,
        stockUnit,
        'AVAILABLE',
        location,
        chemical ? chemicalBatchNumber : data.batch_number || null,
        chemical ? chemicalBatchNumber : null,
        manufacturer,
        vendorName || null,
        vendorBillNo || null,
        makeGrade || null,
        receivedBy || null,
        receivedDate || null,
        chemical ? chemical.expiryDate : data.expiry_date || null,
        masterDetails.glassware_type,
        masterDetails.capacity,
        masterDetails.capacity_unit,
        masterDetails.material,
        masterDetails.glass_class,
        masterDetails.graduation,
        masterDetails.equipment_type,
        masterDetails.model_number,
        masterDetails.technical_specifications,
        masterDetails.calibration_required,
        masterDetails.calibration_frequency,
        masterDetails.warranty_applicable,
        chemical?.form || null,
        chemical?.capacity || null,
        chemical?.unit || null,
        packageCount,
        chemical?.packageUnit || null
      ]);
      inventoryId = result.insertId;
      balanceAfter = quantity;
    }
    if (chemical) {
      const [receipt] = await conn.query(`
        INSERT INTO inventory_stock_receipts(
          inventory_id,package_count,package_capacity,measurement_unit,received_quantity,
          packaging_type,receipt_date,vendor_id,vendor_bill_no,received_by,created_by,
          unit_price,discount_percentage,gst_percentage,total_amount
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `, [
        inventoryId, packageCount, chemical.capacity, chemical.unit, quantity,
        chemical.packageUnit, receivedDate || null, vendorMaster?.id || null,
        vendorBillNo || null, receivedBy || null, user.id,
        unitPrice, discountPercentage, gstPercentage, totalAmount
      ]);
      receiptId = receipt.insertId;
    }
    await conn.query(
      'INSERT INTO inventory_transactions(inventory_id,actor_id,action,quantity,unit,details) VALUES(?,?,?,?,?,?)',
      [inventoryId, user.id, 'ADD', quantity, stockUnit, JSON.stringify({
      asset_code: assetCode,
      receipt_id: receiptId,
      package_count: packageCount,
      glassware_master_id: glasswareMaster?.id || null,
      equipment_master_id: equipmentMaster?.id || null,
      glassware_details: glasswareMaster ? {
        glassware_type: masterDetails.glassware_type,
        capacity: masterDetails.capacity,
        capacity_unit: masterDetails.capacity_unit,
        material: masterDetails.material,
        glass_class: masterDetails.glass_class,
        graduation: masterDetails.graduation
      } : null,
      equipment_details: equipmentMaster ? {
        equipment_type: masterDetails.equipment_type,
        model_number: masterDetails.model_number,
        technical_specifications: masterDetails.technical_specifications,
        calibration_required: masterDetails.calibration_required,
        calibration_frequency: masterDetails.calibration_frequency,
        warranty_applicable: masterDetails.warranty_applicable
      } : null,
      chemical_form: chemical?.form || null,
      batch_number: chemicalBatchNumber || data.batch_number || null,
      expiry_date: chemical?.expiryDate || data.expiry_date || null,
      container_capacity: chemical?.capacity || null,
      container_unit: chemical?.unit || null,
      balance_after: balanceAfter
      })]
    );
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  await audit(
    user.id,
    addedToExistingLine ? 'INVENTORY_RESTOCKED' : 'INVENTORY_CREATED',
    'inventory_items',
    inventoryId,
    {
      asset_code: assetCode,
      receipt_id: receiptId,
      package_count: packageCount,
      quantity: addedToExistingLine ? auditQuantity : undefined,
      unit: addedToExistingLine ? auditUnit : undefined
    },
    user.ip
  );
  return { inventoryId, addedToExistingLine };
}

async function assign(id, employeeId, rawQuantity, remarks, actor) {
  const assignmentRemarks = String(remarks || '').trim();
  if (assignmentRemarks.length > 500) throw new Error('INVALID_REMARKS');
  const conn = await db.getConnection();
  let assignmentId;
  let item;
  let quantity;
  let issuedQuantity;
  let issuedUnit;

  try {
    await conn.beginTransaction();

    const [items] = await conn.query(
      `SELECT i.*, (i.expiry_date IS NOT NULL AND i.expiry_date<CURDATE()) AS expired
       FROM inventory_items i WHERE i.id=? FOR UPDATE`,
      [id]
    );
    if (!items.length) throw new Error('NOT_FOUND');
    item = items[0];

    const enteredQuantity = normalizeStockQuantity(rawQuantity, Boolean(item.chemical_form));
    if (item.chemical_form) {
      if (!Number.isInteger(enteredQuantity)) throw new Error('INVALID_QUANTITY');
      const stockUnit = normalizeUnit(item.container_unit);
      if (!stockUnit || !allowedUnitsFor(item.chemical_form).includes(stockUnit)) {
        throw new Error('INVALID_UNIT');
      }
      const containerCapacity = Number(item.container_capacity);
      if (!Number.isFinite(containerCapacity) || containerCapacity <= 0) {
        throw new Error('INVALID_QUANTITY');
      }
      const convertedQuantity = enteredQuantity * containerCapacity;
      if (!Number.isFinite(convertedQuantity) || convertedQuantity > MAX_QUANTITY) {
        throw new Error('INVALID_QUANTITY');
      }
      quantity = Number(convertedQuantity.toFixed(3));
      issuedQuantity = enteredQuantity;
      issuedUnit = item.packaging_type || 'package';
    } else {
      if (requiresWholeQuantity(item.item_type, item.unit) && !Number.isInteger(enteredQuantity)) {
        throw new Error('INVALID_QUANTITY');
      }
      quantity = enteredQuantity;
      issuedQuantity = enteredQuantity;
      issuedUnit = item.unit;
    }
    if (item.status !== 'AVAILABLE' || item.expired || Number(item.quantity) < quantity) {
      throw new Error('INSUFFICIENT');
    }

    const [employees] = await conn.query(`
      SELECT id,status
      FROM employees
      WHERE id=? AND status='ACTIVE'
      LIMIT 1
    `, [employeeId]);
    if (!employees.length) throw new Error('INVALID_EMPLOYEE');

    const [stockUpdate] = await conn.query(`
      UPDATE inventory_items
      SET quantity=quantity-?,
          status=CASE WHEN quantity-?=0 THEN 'ASSIGNED' ELSE 'AVAILABLE' END
      WHERE id=? AND status='AVAILABLE' AND quantity>=?
    `, [quantity, quantity, id, quantity]);
    if (stockUpdate.affectedRows !== 1) throw new Error('INSUFFICIENT');

    const [assignment] = await conn.query(`
      INSERT INTO inventory_assignments(
        inventory_id,employee_id,remarks,quantity,unit,chemical_form,batch_number,expiry_date,
        container_capacity,container_unit,assigned_by
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    `, [
      id, employeeId, assignmentRemarks || null, issuedQuantity, issuedUnit,
      item.chemical_form, item.batch_number,
      item.expiry_date, item.container_capacity, item.container_unit, actor.id
    ]);
    assignmentId = assignment.insertId;

    await conn.query(`
      INSERT INTO inventory_transactions(inventory_id,assignment_id,employee_id,actor_id,action,quantity,unit,details)
      VALUES(?,?,?,?,?,?,?,?)
    `,     [id, assignmentId, employeeId, actor.id, 'ASSIGN', quantity,
      item.chemical_form ? (item.container_unit || item.unit) : item.unit,
      JSON.stringify({
        remarks: assignmentRemarks || null,
        batch_number: item.batch_number,
        expiry_date: item.expiry_date,
        chemical_form: item.chemical_form,
        container_capacity: item.container_capacity,
        container_unit: item.container_unit,
        balance_after: Number(item.quantity) - quantity
      })]);

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  await audit(actor.id, 'INVENTORY_ASSIGNED', 'inventory_items', id, {
    assignment_id: assignmentId,
    employee_id: employeeId,
    quantity,
    unit: item.chemical_form ? (item.container_unit || item.unit) : item.unit,
    batch_number: item.batch_number,
    expiry_date: item.expiry_date
  }, actor.ip);
  return assignmentId;
}


async function assignment(id) {
  const [rows] = await db.query(`
    SELECT a.*,i.name AS item_name,i.serial_number,i.item_type,i.status AS inventory_status,
           i.quantity AS available_quantity,i.expiry_date AS inventory_expiry_date,
           i.packaging_type,i.chemical_form AS current_chemical_form,
           COALESCE(e.name,u.name) AS employee_name,
           COALESCE(e.employee_code,u.employee_code) AS employee_code
    FROM inventory_assignments a
    JOIN inventory_items i ON i.id=a.inventory_id
    LEFT JOIN users u ON u.id=a.user_id
    LEFT JOIN employees e ON e.id=a.employee_id
    WHERE a.id=?
    LIMIT 1
  `, [id]);
  if (!rows.length) return null;
  const row = rows[0];
  const legacyChemical = row.chemical_form &&
    row.unit === row.container_unit && Number(row.container_capacity) > 0;
  row.issued_quantity = legacyChemical
    ? Number((Number(row.quantity) / Number(row.container_capacity)).toFixed(3))
    : Number(row.quantity);
  row.issued_unit = row.chemical_form
    ? (row.packaging_type || row.unit || 'package')
    : row.unit;
  return row;
}

async function editAssignment(id, rawQuantity, remarks, reason, actor) {
  const assignmentId = Number(id);
  const newRemarks = String(remarks || '').trim();
  const correctionReason = String(reason || '').trim();
  if (!Number.isSafeInteger(assignmentId) || assignmentId <= 0) throw new Error('NOT_FOUND');
  if (newRemarks.length > 500) throw new Error('INVALID_REMARKS');
  if (!correctionReason || correctionReason.length > 500) throw new Error('INVALID_CORRECTION_REASON');

  const conn = await db.getConnection();
  let auditDetails;
  try {
    await conn.beginTransaction();
    const [assignmentRows] = await conn.query(
      'SELECT * FROM inventory_assignments WHERE id=? FOR UPDATE',
      [assignmentId]
    );
    if (!assignmentRows.length) throw new Error('NOT_FOUND');
    const current = assignmentRows[0];
    const [itemRows] = await conn.query(
      'SELECT *, (expiry_date IS NOT NULL AND expiry_date<CURDATE()) AS expired FROM inventory_items WHERE id=? FOR UPDATE',
      [current.inventory_id]
    );
    if (!itemRows.length) throw new Error('NOT_FOUND');
    const item = itemRows[0];

    if (!['AVAILABLE', 'ASSIGNED'].includes(item.status) || item.expired) {
      throw new Error('INVENTORY_STATUS_BLOCKS_CORRECTION');
    }

    const nextIssuedQuantity = normalizeStockQuantity(rawQuantity, Boolean(current.chemical_form));
    let oldStockDeltaQuantity = Number(current.quantity);
    let nextStockDeltaQuantity = nextIssuedQuantity;
    let issuedUnit = current.unit;
    let stockUnit = item.unit;

    if (current.chemical_form) {
      const capacity = Number(current.container_capacity);
      const chemicalUnit = normalizeUnit(current.container_unit);
      if (!Number.isFinite(capacity) || capacity <= 0 ||
          !chemicalUnit || !allowedUnitsFor(current.chemical_form).includes(chemicalUnit) ||
          !Number.isInteger(nextIssuedQuantity)) {
        throw new Error('INVALID_QUANTITY');
      }
      const legacy = current.unit === current.container_unit;
      oldStockDeltaQuantity = legacy
        ? Number(current.quantity)
        : Number(current.quantity) * capacity;
      nextStockDeltaQuantity = nextIssuedQuantity * capacity;
      issuedUnit = current.packaging_type || item.packaging_type || 'package';
      stockUnit = current.container_unit || item.container_unit || item.unit;
    } else if (requiresWholeQuantity(item.item_type, current.unit) &&
               !Number.isInteger(nextIssuedQuantity)) {
      throw new Error('INVALID_QUANTITY');
    }

    if (!Number.isFinite(oldStockDeltaQuantity) || !Number.isFinite(nextStockDeltaQuantity) ||
        nextStockDeltaQuantity > MAX_QUANTITY) throw new Error('INVALID_QUANTITY');

    const oldIssuedQuantity = current.chemical_form &&
      current.unit === current.container_unit && Number(current.container_capacity) > 0
      ? Number((Number(current.quantity) / Number(current.container_capacity)).toFixed(3))
      : Number(current.quantity);
    const stockDelta = Number((oldStockDeltaQuantity - nextStockDeltaQuantity).toFixed(3));
    const currentStock = Number(item.quantity);
    const nextStock = Number((currentStock + stockDelta).toFixed(3));
    if (!Number.isFinite(nextStock) || nextStock < 0 || nextStock > MAX_QUANTITY) {
      throw new Error('INSUFFICIENT');
    }

    await conn.query(`
      UPDATE inventory_items
      SET quantity=?,status=?
      WHERE id=?
    `, [nextStock, nextStock === 0 ? 'ASSIGNED' : 'AVAILABLE', item.id]);

    await conn.query(`
      UPDATE inventory_assignments
      SET quantity=?,unit=?,remarks=?
      WHERE id=?
    `, [nextIssuedQuantity, issuedUnit, newRemarks || null, assignmentId]);

    const details = {
      correction_reason: correctionReason,
      old_issued_quantity: oldIssuedQuantity,
      new_issued_quantity: nextIssuedQuantity,
      issued_unit: issuedUnit,
      stock_delta: stockDelta,
      stock_unit: stockUnit,
      balance_before: currentStock,
      balance_after: nextStock,
      previous_remarks: current.remarks || null,
      new_remarks: newRemarks || null
    };
    await conn.query(`
      INSERT INTO inventory_transactions(
        inventory_id,assignment_id,employee_id,actor_id,action,quantity,unit,details
      ) VALUES(?,?,?,?, 'UPDATE', ?, ?, ?)
    `, [
      item.id, assignmentId, current.employee_id, actor.id,
      stockDelta, stockUnit, JSON.stringify(details)
    ]);
    await conn.query(`
      INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,details,ip_address)
      VALUES(?, 'ASSIGNMENT_CORRECTED', 'inventory_assignments', ?, ?, ?)
    `, [
      actor.id, String(assignmentId),
      JSON.stringify({
        inventory_id: item.id,
        employee_id: current.employee_id,
        old_quantity: oldIssuedQuantity,
        new_quantity: nextIssuedQuantity,
        unit: issuedUnit,
        stock_delta: stockDelta,
        stock_unit: stockUnit,
        reason: correctionReason
      }),
      actor.ip || null
    ]);
    auditDetails = details;
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return auditDetails;
}

async function assignments(user, employeeId) {
  const params = [];
  let employeeFilter = '';
  if (employeeId) {
    const parsedId = Number(employeeId);
    if (!Number.isInteger(parsedId) || parsedId <= 0) throw new Error('INVALID_EMPLOYEE');
    employeeFilter = 'WHERE a.employee_id=?';
    params.push(parsedId);
  }
  const [rows] = await db.query(`
    SELECT a.*,i.name AS item_name,i.serial_number,i.item_type,i.location,
           i.packaging_type,
           CONCAT_WS(', ',NULLIF(i.vendor_bill_no,''),(
             SELECT GROUP_CONCAT(DISTINCT r.vendor_bill_no ORDER BY r.vendor_bill_no SEPARATOR ', ')
             FROM inventory_stock_receipts r
             WHERE r.inventory_id=i.id AND r.vendor_bill_no IS NOT NULL
               AND COALESCE(r.vendor_bill_no,'')<>COALESCE(i.vendor_bill_no,'')
           )) AS vendor_bill_no,
           COALESCE(e.name,u.name) AS employee_name,
           COALESCE(e.employee_code,u.employee_code) AS employee_code,
           COALESCE(ab.name,'Deleted user') AS assigned_by_name
    FROM inventory_assignments a
    JOIN inventory_items i ON i.id=a.inventory_id
    LEFT JOIN users u ON u.id=a.user_id
    LEFT JOIN employees e ON e.id=a.employee_id
    LEFT JOIN users ab ON ab.id=a.assigned_by
    ${employeeFilter}
    ORDER BY a.assigned_at DESC,a.id DESC
  `, params);
  return rows.map(row => {
    const isLegacyChemicalAssignment = row.chemical_form &&
      row.unit === row.container_unit &&
      Number(row.container_capacity) > 0;
    const issuedUnit = row.chemical_form
      ? (row.packaging_type || row.unit || 'package')
      : row.unit;
    const issuedQuantity = isLegacyChemicalAssignment
      ? Number((Number(row.quantity) / Number(row.container_capacity)).toFixed(3))
      : Number(row.quantity);
    return {
      ...row,
      issued_quantity: issuedQuantity,
      issued_unit: issuedUnit,
      issued_unit_plural: row.chemical_form
        ? pluralPackagingType(issuedUnit)
        : issuedUnit
    };
  });
}

async function transactions(user) {
  const [rows] = await db.query(`
    SELECT t.*,i.name AS item_name,i.chemical_form,i.packaging_type,
           i.container_capacity,i.container_unit,
           COALESCE(actor.name,'Deleted user') AS actor_name,COALESCE(e.name,u.name) AS affected_user
    FROM inventory_transactions t
    JOIN inventory_items i ON i.id=t.inventory_id
    LEFT JOIN users actor ON actor.id=t.actor_id
    LEFT JOIN users u ON u.id=t.user_id
    LEFT JOIN employees e ON e.id=t.employee_id
    ORDER BY t.created_at DESC LIMIT 500
  `);
  return rows;
}

async function transactionsForItem(user, inventoryId) {
  const item = await get(inventoryId);
  if (!item) throw new Error('NOT_FOUND');

  const [rows] = await db.query(`
    SELECT t.*,i.name AS item_name,i.chemical_form,i.packaging_type,
           i.container_capacity,i.container_unit,
           COALESCE(actor.name,'Deleted user') AS actor_name,COALESCE(e.name,u.name) AS affected_user
    FROM inventory_transactions t
    JOIN inventory_items i ON i.id=t.inventory_id
    LEFT JOIN users actor ON actor.id=t.actor_id
    LEFT JOIN users u ON u.id=t.user_id
    LEFT JOIN employees e ON e.id=t.employee_id
    WHERE t.inventory_id=?
    ORDER BY t.created_at DESC
  `, [inventoryId]);
  return rows;
}

module.exports = {
  list,
  assignableItems,
  get,
  chemicalBills,
  billRecords,
  billRecord,
  create,
  assign,
  assignment,
  editAssignment,
  assignments,
  transactions,
  transactionsForItem,
};
