package in.doserelay;

import java.security.Principal;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

record Account(UUID id, String login, String role, UUID clinic) {}

@org.springframework.stereotype.Component
record Accounts(JdbcTemplate db) {
  Account current(Principal user) {
    return db.queryForObject(
        "SELECT * FROM accounts WHERE login=?",
        (r, i) ->
            new Account(
                r.getObject("id", UUID.class),
                r.getString("login"),
                r.getString("role"),
                r.getObject("clinic_id", UUID.class)),
        user.getName());
  }
}
