-- Read-only. Expect no rows. Include missing opening balances and orphan entries.
WITH totals AS (
  SELECT user_id, currency, sum(amount) AS ledger_balance,
         count(*) FILTER (WHERE kind='opening') AS openings
  FROM wallet_entries GROUP BY user_id, currency
), balances AS (
  SELECT id AS user_id, currency, actual_balance
  FROM users CROSS JOIN LATERAL
    (VALUES ('USD',balance_usd), ('SYP',balance_syp)) v(currency,actual_balance)
)
SELECT user_id, currency, actual_balance, ledger_balance, openings
FROM balances FULL JOIN totals USING(user_id,currency)
WHERE openings IS DISTINCT FROM 1 OR actual_balance IS DISTINCT FROM ledger_balance;
