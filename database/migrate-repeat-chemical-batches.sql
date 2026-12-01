USE company_inventory;

ALTER TABLE inventory_items
  DROP INDEX uq_inventory_chemical_batch_key,
  ADD INDEX idx_inventory_chemical_batch(chemical_id,batch_number);
