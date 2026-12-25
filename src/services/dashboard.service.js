const db = require('../config/db');

const EXPIRY_WARNING_DAYS = 30;
const RECENT_ACTIVITY_LIMIT = 12;

async function dashboard() {
  const [[summary]] = await db.query(`
    SELECT COUNT(DISTINCT product_id) AS total
    FROM inventory_items
  `);

  const [availableCategoryTotals] = await db.query(`
    SELECT CASE
             WHEN chemical_id IS NOT NULL THEN 'chemicals'
             WHEN glassware_master_id IS NOT NULL THEN 'glassware'
             WHEN equipment_master_id IS NOT NULL THEN 'equipment'
           END AS category,
           SUM(CASE
             WHEN chemical_id IS NOT NULL THEN
               COALESCE(FLOOR(quantity/NULLIF(container_capacity,0)),package_count,0)
             ELSE quantity
           END) AS quantity
    FROM inventory_items
    WHERE status='AVAILABLE'
      AND quantity>0
      AND (expiry_date IS NULL OR expiry_date>=CURDATE())
      AND (chemical_id IS NOT NULL OR glassware_master_id IS NOT NULL
           OR equipment_master_id IS NOT NULL)
    GROUP BY CASE
               WHEN chemical_id IS NOT NULL THEN 'chemicals'
               WHEN glassware_master_id IS NOT NULL THEN 'glassware'
               WHEN equipment_master_id IS NOT NULL THEN 'equipment'
             END
  `);
  const availableByCategory = { chemicals: 0, glassware: 0, equipment: 0 };
  for (const total of availableCategoryTotals) {
    availableByCategory[total.category] = Number(total.quantity);
  }

  const [lowStockProducts] = await db.query(`
    SELECT p.id,COALESCE(MAX(c.name),p.name) AS name,p.item_type,p.unit,p.minimum_stock,
           COALESCE(SUM(CASE
             WHEN i.status='AVAILABLE'
               AND (i.expiry_date IS NULL OR i.expiry_date>=CURDATE())
             THEN i.quantity ELSE 0
           END),0) AS available_quantity
    FROM inventory_products p
    JOIN inventory_items i ON i.product_id=p.id
    LEFT JOIN chemical_master c ON c.id=i.chemical_id
    WHERE p.minimum_stock>0 AND i.status<>'RETIRED'
    GROUP BY p.id,p.name,p.item_type,p.unit,p.minimum_stock
    HAVING available_quantity<=p.minimum_stock
    ORDER BY available_quantity ASC,name
  `);

  const [expiringBatches] = await db.query(`
    SELECT i.id,i.product_id,i.name,i.batch_number,i.unit,
           i.quantity AS central_quantity,i.status,i.location,
           DATE_FORMAT(i.expiry_date,'%Y-%m-%d') AS expiry_date,
           DATEDIFF(i.expiry_date,CURDATE()) AS days_to_expiry
    FROM inventory_items i
    WHERE i.expiry_date IS NOT NULL
      AND i.expiry_date<=DATE_ADD(CURDATE(),INTERVAL ${EXPIRY_WARNING_DAYS} DAY)
      AND i.status<>'RETIRED'
      AND (i.quantity>0 OR i.status='ASSIGNED')
    ORDER BY i.expiry_date ASC,i.name ASC,i.batch_number ASC
  `);

  const [recentActivity] = await db.query(`
    SELECT t.id,t.action,
           CASE WHEN i.chemical_form IS NOT NULL AND i.packaging_type IS NOT NULL
                    AND i.container_capacity>0
             THEN ROUND(t.quantity/i.container_capacity,3)
             ELSE t.quantity
           END AS quantity,
           CASE WHEN i.chemical_form IS NOT NULL AND i.packaging_type IS NOT NULL
             THEN i.packaging_type
             ELSE t.unit
           END AS unit,
           i.container_capacity,i.container_unit,
           t.created_at,t.details,
           i.id AS inventory_id,i.name AS item_name,
           COALESCE(e.name,u.name) AS employee_name,
           COALESCE(actor.name,'Deleted user') AS actor_name
    FROM inventory_transactions t
    JOIN inventory_items i ON i.id=t.inventory_id
    LEFT JOIN employees e ON e.id=t.employee_id
    LEFT JOIN users u ON u.id=t.user_id
    LEFT JOIN users actor ON actor.id=t.actor_id
    ORDER BY t.created_at DESC,t.id DESC
    LIMIT ${RECENT_ACTIVITY_LIMIT}
  `);

  return {
    summary,
    availableByCategory,
    lowStockProducts,
    expiringBatches,
    recentActivity,
    expiryWarningDays: EXPIRY_WARNING_DAYS
  };
}

module.exports = { dashboard };
