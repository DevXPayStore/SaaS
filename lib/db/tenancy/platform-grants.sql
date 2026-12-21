GRANT SELECT ON platform_admins, stores, store_domains TO platform_web;
GRANT SELECT, INSERT, DELETE ON platform_sessions TO platform_web;
GRANT SELECT, INSERT ON platform_audit TO platform_web;
GRANT INSERT(slug,name), UPDATE(status) ON stores TO platform_web;
GRANT INSERT(username,password,full_name,role,active), SELECT(id) ON admins TO platform_web;
GRANT INSERT(admin_id,role,active) ON store_memberships TO platform_web;
GRANT SELECT(store_id), DELETE ON store_sessions TO platform_web;
GRANT USAGE ON SEQUENCE admins_id_seq TO platform_web;
