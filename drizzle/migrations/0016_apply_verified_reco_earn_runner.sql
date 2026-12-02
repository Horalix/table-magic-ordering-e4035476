DO $apply$
DECLARE v_sql text;
BEGIN
  SELECT r.content INTO v_sql
    FROM net._http_response r
   WHERE r.status_code = 200 AND md5(r.content) = '146270e23e5d1c612814d48a507aeff3'
   ORDER BY r.created DESC
   LIMIT 1;
  IF v_sql IS NULL THEN
    RAISE EXCEPTION '20261121100000_reco_earn.sql has not arrived exactly (md5 146270e23e5d1c612814d48a507aeff3); run step 1 again';
  END IF;
  EXECUTE v_sql;
  RAISE NOTICE 'applied 20261121100000_reco_earn.sql';
END $apply$;