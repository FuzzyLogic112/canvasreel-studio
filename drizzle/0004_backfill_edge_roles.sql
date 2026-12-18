UPDATE edges SET role = 'first_frame'
WHERE role = 'prompt'
  AND from_id IN (SELECT id FROM nodes WHERE type = 'image')
  AND to_id IN (SELECT id FROM nodes WHERE type = 'video');
--> statement-breakpoint
UPDATE edges SET role = 'soundtrack'
WHERE role = 'prompt'
  AND from_id IN (SELECT id FROM nodes WHERE type = 'audio')
  AND to_id IN (SELECT id FROM nodes WHERE type = 'video');
--> statement-breakpoint
UPDATE edges SET role = 'reference'
WHERE role = 'prompt'
  AND from_id IN (SELECT id FROM nodes WHERE type IN ('image', 'video'))
  AND to_id IN (SELECT id FROM nodes WHERE type = 'image');
