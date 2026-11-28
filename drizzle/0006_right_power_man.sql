CREATE TABLE `saved_model_connections` (
	`user_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`api_base_url` text NOT NULL,
	`model_id` text NOT NULL,
	`encrypted_api_key` text NOT NULL,
	`key_iv` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `provider_id`, `api_base_url`)
);
