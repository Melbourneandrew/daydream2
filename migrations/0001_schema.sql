CREATE TABLE alembic_version (
	version_num VARCHAR(32) NOT NULL, 
	CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
);
CREATE TABLE concepts (
	id VARCHAR(36) NOT NULL, 
	content TEXT NOT NULL, 
	parent1_id VARCHAR(36), 
	parent2_id VARCHAR(36), 
	dream_id VARCHAR(36) NOT NULL, 
	created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(dream_id) REFERENCES dreams (id) ON DELETE CASCADE, 
	FOREIGN KEY(parent1_id) REFERENCES concepts (id), 
	FOREIGN KEY(parent2_id) REFERENCES concepts (id)
);
CREATE TABLE dreams (
	id VARCHAR(36) NOT NULL, 
	created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL, 
	PRIMARY KEY (id)
);
CREATE INDEX ix_dreams_created_at_desc ON dreams (created_at);
CREATE INDEX ix_dreams_id ON dreams (id);
CREATE INDEX ix_concepts_dream_id ON concepts (dream_id);
CREATE INDEX ix_concepts_id ON concepts (id);
CREATE TABLE ai_usage(day TEXT PRIMARY KEY, calls INTEGER NOT NULL);
