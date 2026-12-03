IF OBJECT_ID('dbo.business_configuration', 'U') IS NULL
CREATE TABLE dbo.business_configuration (
  tenant_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
  revision INT NOT NULL CHECK (revision > 0),
  document NVARCHAR(MAX) NOT NULL CHECK (ISJSON(document) = 1),
  updated_by UNIQUEIDENTIFIER NOT NULL,
  updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
IF OBJECT_ID('dbo.business_configuration_audit', 'U') IS NULL
CREATE TABLE dbo.business_configuration_audit (
  id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY DEFAULT NEWID(),
  tenant_id UNIQUEIDENTIFIER NOT NULL,
  revision INT NOT NULL CHECK (revision > 0),
  document NVARCHAR(MAX) NOT NULL CHECK (ISJSON(document) = 1),
  actor_id UNIQUEIDENTIFIER NOT NULL,
  occurred_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT uq_business_configuration_revision UNIQUE (tenant_id, revision)
);
