package in.doserelay;

import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration
@Profile("demo & migrate")
class Demo {
  @Bean
  ApplicationRunner seed(
      JdbcTemplate db, TransactionTemplate tx, @Value("${DEMO_PASSWORD}") String password) {
    if (password.length() < 16 || password.length() > 64)
      throw new IllegalArgumentException("Use 16-64 demo characters");
    return args -> {
      String hash = new BCryptPasswordEncoder(12).encode(password);
      tx.executeWithoutResult(
          status -> {
            db.execute("SELECT pg_advisory_xact_lock(72461)");
            if (db.queryForObject("SELECT count(*) FROM accounts", Integer.class) > 0) return;
            for (int i = 1; i <= 2; i++) {
              UUID clinic =
                  db.queryForObject(
                      """
                      INSERT INTO clinics(name,district,location) VALUES (?,?,?) RETURNING id
                      """,
                      UUID.class,
                      i == 1 ? "Willow Health Centre" : "Lakeview Clinic",
                      i == 1 ? "Kapurthala" : "Jalandhar",
                      i == 1 ? "Phagwara" : "Model Town");
              db.update(
                  "INSERT INTO accounts(login,password_hash,role,clinic_id) VALUES (?,?,'STAFF',?)",
                  "staff" + i,
                  hash,
                  clinic);
              db.update(
                  """
INSERT INTO vaccination_drives(clinic_id,capacity,opens_at,cutoff_at,starts_at,published_at)
VALUES (?,?,now()-interval '1 day',now()+interval '6 days',now()+interval '7 days',now())
""",
                  clinic,
                  i == 1 ? 1 : 100);
            }
            db.update(
                "INSERT INTO accounts(login,password_hash,role) SELECT 'resident'||i,?,'RESIDENT'"
                    + " FROM generate_series(1,500) i",
                hash);
            db.update(
                "INSERT INTO accounts(login,password_hash,role) VALUES ('operator',?,'OPERATOR')",
                hash);
          });
    };
  }
}
