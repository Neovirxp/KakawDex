-- Default categories for a fresh KakawDex database (not used when importing from Quicken).
-- Loosely modelled on Quicken's default category list.

INSERT INTO categories (name, type) VALUES
  ('Transfer', 'transfer'),
  ('Auto & Transport', 'expense'),
  ('Bills & Utilities', 'expense'),
  ('Education', 'expense'),
  ('Entertainment', 'expense'),
  ('Fees & Charges', 'expense'),
  ('Food & Dining', 'expense'),
  ('Gifts & Donations', 'expense'),
  ('Health & Fitness', 'expense'),
  ('Home', 'expense'),
  ('Insurance', 'expense'),
  ('Kids', 'expense'),
  ('Personal Care', 'expense'),
  ('Pets', 'expense'),
  ('Shopping', 'expense'),
  ('Taxes', 'expense'),
  ('Travel', 'expense'),
  ('Uncategorized', 'expense'),
  ('Salary', 'income'),
  ('Bonus', 'income'),
  ('Interest Income', 'income'),
  ('Investment Income', 'income'),
  ('Refunds & Reimbursements', 'income'),
  ('Other Income', 'income');

WITH c(parent, name) AS (VALUES
  ('Auto & Transport', 'Fuel'),
  ('Auto & Transport', 'Parking & Tolls'),
  ('Auto & Transport', 'Public Transport'),
  ('Auto & Transport', 'Ride Sharing'),
  ('Auto & Transport', 'Service & Parts'),
  ('Bills & Utilities', 'Electricity'),
  ('Bills & Utilities', 'Gas'),
  ('Bills & Utilities', 'Internet'),
  ('Bills & Utilities', 'Mobile Phone'),
  ('Bills & Utilities', 'Water'),
  ('Bills & Utilities', 'Subscriptions'),
  ('Food & Dining', 'Groceries'),
  ('Food & Dining', 'Restaurants'),
  ('Food & Dining', 'Fast Food'),
  ('Food & Dining', 'Coffee Shops'),
  ('Health & Fitness', 'Doctor'),
  ('Health & Fitness', 'Pharmacy'),
  ('Health & Fitness', 'Gym'),
  ('Home', 'Rent'),
  ('Home', 'Mortgage'),
  ('Home', 'Maintenance'),
  ('Home', 'Furnishings'),
  ('Shopping', 'Clothing'),
  ('Shopping', 'Electronics'),
  ('Travel', 'Air Travel'),
  ('Travel', 'Hotel')
)
INSERT INTO categories (name, type, parent_id)
SELECT c.name, 'expense', p.id
FROM c JOIN categories p ON p.name = c.parent AND p.parent_id IS NULL;
