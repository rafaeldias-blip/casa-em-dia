CREATE TABLE `finance_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`amount` real NOT NULL,
	`month` text NOT NULL,
	`due_day` integer,
	`paid` integer DEFAULT false NOT NULL,
	`recurring` integer DEFAULT false NOT NULL,
	`installment_current` integer,
	`installment_total` integer,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
