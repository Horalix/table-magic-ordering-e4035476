DO $apply$
DECLARE v_sql text;
BEGIN
  SELECT r.content INTO v_sql
    FROM net._http_response r
   WHERE r.status_code = 200 AND md5(r.content) = 'b270085bdb50426e4036c8d188bbc67a'
   ORDER BY r.created DESC
   LIMIT 1;
  IF v_sql IS NULL THEN
    RAISE EXCEPTION '20261202100000_hide_dish_costs.sql has not arrived exactly (md5 b270085bdb50426e4036c8d188bbc67a); run step 1 again';
  END IF;
  EXECUTE v_sql;
  RAISE NOTICE 'applied 20261202100000_hide_dish_costs.sql';
END $apply$;