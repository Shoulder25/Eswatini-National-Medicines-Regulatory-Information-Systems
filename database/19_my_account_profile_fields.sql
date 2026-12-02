-- Add optional contact and job identity fields for each staff member's account page.
USE enmris;

ALTER TABLE app_users
  ADD COLUMN phone_number VARCHAR(32) NULL AFTER email,
  ADD COLUMN job_title VARCHAR(120) NULL AFTER phone_number,
  ADD COLUMN department VARCHAR(120) NULL AFTER job_title;
