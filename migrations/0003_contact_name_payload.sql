-- Contact inbox: the form's own fields as the owner receives them, and the
-- path the message came from. 0001 created shipsite_contact_messages with
-- (id, email, message, created_at); the finding requires the payload JSON
-- (name, email, message), the name column beside the raw fields, and `path`.
ALTER TABLE shipsite_contact_messages ADD COLUMN name TEXT;
ALTER TABLE shipsite_contact_messages ADD COLUMN payload TEXT;
ALTER TABLE shipsite_contact_messages ADD COLUMN path TEXT;
