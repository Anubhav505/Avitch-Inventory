-- Non-destructive migration: grantable assignment correction permission.
-- Do not run database/schema.sql against an existing database.
INSERT IGNORE INTO permissions(code,name,description)
VALUES('ASSIGNMENT_EDIT','Correct assignments','Correct issued quantities and remarks with audit history');
