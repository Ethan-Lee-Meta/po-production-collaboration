INSERT INTO workflow_responsibility_assignments (
  responsibility_key,
  variant,
  role_key,
  user_id
)
SELECT
  'special_process_decision',
  'default',
  'sales',
  users.id
FROM users
INNER JOIN user_roles ON user_roles.user_id = users.id
INNER JOIN roles ON roles.id = user_roles.role_id
WHERE users.username = 'liu-liang'
  AND users.state = 'active'
  AND roles.key = 'sales'
ON CONFLICT (responsibility_key, variant) DO NOTHING;
