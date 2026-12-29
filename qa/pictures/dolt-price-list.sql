-- The four queries behind the "Price list history" dashboard, run on the `shop` Dolt database.

-- Average price after each commit
SELECT DATE(commit_date) AS `Date`, ROUND(AVG(price), 2) AS `Average price` FROM dolt_history_products GROUP BY commit_hash, commit_date ORDER BY commit_date;

-- Price changes on record
SELECT COUNT(*) AS `Price changes` FROM dolt_diff_products WHERE diff_type = 'modified' AND from_price <> to_price;

-- Biggest price changes
SELECT to_name AS `Product`, from_price AS `Before`, to_price AS `After`, ROUND((to_price - from_price) * 100 / from_price, 1) AS `Change %` FROM dolt_diff_products WHERE diff_type = 'modified' AND from_price <> to_price ORDER BY ABS((to_price - from_price) / from_price) DESC, to_commit_date DESC LIMIT 8;

-- Commits by author
SELECT committer AS `Author`, COUNT(*) AS `Commits` FROM dolt_log WHERE email IN ('nora@example.com', 'sam@example.com', 'lina@example.com') GROUP BY committer ORDER BY `Commits` DESC;
