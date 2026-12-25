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
      JdbcTemplate db,
      TransactionTemplate tx,
      @Value("${DEMO_PASSWORD}") String password,
      @Value("${STAFF_PASSWORD}") String staff,
      @Value("${OPERATOR_PASSWORD}") String operator,
      @Value("${ROTATE_DEMO_CREDENTIALS:false}") boolean rotate) {
    if (java.util.stream.Stream.of(password, staff, operator)
            .filter(s -> s.matches("[!-~]{16,64}"))
            .distinct()
            .count()
        != 3)
      throw new IllegalArgumentException(
          "Provide three distinct demo passwords of 16-64 printable ASCII characters without"
              + " spaces");
    return args -> {
      var encoder = new BCryptPasswordEncoder(12);
      String hash = encoder.encode(password);
      String staffHash = encoder.encode(staff);
      String operatorHash = encoder.encode(operator);
      tx.executeWithoutResult(
          status -> {
            db.execute("SELECT pg_advisory_xact_lock(72461)");
            if (db.queryForObject("SELECT count(*) FROM accounts", Integer.class) > 0) {
              if (rotate) {
                db.update(
                    "UPDATE accounts SET password_hash=CASE role WHEN 'STAFF' THEN ? WHEN"
                        + " 'OPERATOR' THEN ? ELSE ? END",
                    staffHash,
                    operatorHash,
                    hash);
                db.update("DELETE FROM spring_session");
              } else if (db.queryForObject(
                  "SELECT EXISTS(SELECT 1 FROM accounts GROUP BY password_hash HAVING"
                      + " count(DISTINCT role)>1)",
                  Boolean.class)) {
                throw new IllegalStateException(
                    "Legacy shared credentials. See README for explicit demo rotation.");
              }
              return;
            }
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
                  staffHash,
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
                operatorHash);
          });
    };
  }
}
