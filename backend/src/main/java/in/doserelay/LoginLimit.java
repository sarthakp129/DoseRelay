package in.doserelay;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.filter.OncePerRequestFilter;

// Installed only in the form-login security chain, after CSRF validation.
final class LoginLimit extends OncePerRequestFilter {
  private final JdbcTemplate db;

  LoginLimit(JdbcTemplate db) {
    this.db = db;
  }

  private boolean admit(String bucket, int limit) {
    return db.update(
            """
INSERT INTO login_limits(bucket) VALUES (?)
ON CONFLICT(bucket) DO UPDATE SET
  attempts=CASE WHEN login_limits.started_at<=statement_timestamp()-interval '1 minute'
    THEN 1 ELSE login_limits.attempts+1 END,
  started_at=CASE WHEN login_limits.started_at<=statement_timestamp()-interval '1 minute'
    THEN statement_timestamp() ELSE login_limits.started_at END
WHERE login_limits.attempts<? OR login_limits.started_at<=statement_timestamp()-interval '1 minute'
""",
            bucket,
            limit)
        == 1;
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    if ("POST".equals(request.getMethod()) && "/api/v1/session".equals(request.getServletPath())) {
      String username = request.getParameter("username");
      if (username == null) username = "";
      // Shared gateway ceiling protects against unbounded creation of username buckets.
      if (!admit("peer:" + request.getRemoteAddr(), 600)
          || !admit(
              "login:" + username.trim().substring(0, Math.min(username.trim().length(), 64)),
              10)) {
        response.setStatus(429);
        response.setHeader("Retry-After", "60");
        response.setContentType("application/problem+json");
        response.getWriter().write("{\"status\":429,\"title\":\"Too many login attempts\"}");
        return;
      }
    }
    chain.doFilter(request, response);
  }
}
