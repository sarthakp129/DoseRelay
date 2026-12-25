package in.doserelay;

import org.postgresql.PGConnection;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration
class DatabaseAccess {
  @Bean
  @Profile("migrate")
  ApplicationRunner provision(
      JdbcTemplate db,
      TransactionTemplate tx,
      @Value("${API_DB_PASSWORD}") String api,
      @Value("${WORKER_DB_PASSWORD}") String worker) {
    if (api.length() < 24 || worker.length() < 24 || api.equals(worker))
      throw new IllegalArgumentException(
          "Provide distinct runtime secrets of at least 24 characters");
    return args ->
        tx.executeWithoutResult(
            status ->
                db.execute(
                    (ConnectionCallback<Void>)
                        conn -> {
                          PGConnection pg = conn.unwrap(PGConnection.class);
                          pg.alterUserPassword("doserelay_api", api.toCharArray(), "scram-sha-256");
                          pg.alterUserPassword(
                              "doserelay_worker", worker.toCharArray(), "scram-sha-256");
                          return null;
                        }));
  }

  @Bean
  @Profile("!migrate")
  ApplicationRunner checkSchema(JdbcTemplate db) {
    return args -> db.execute("SELECT id FROM vaccination_drives LIMIT 0");
  }
}
