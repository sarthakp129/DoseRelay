package in.doserelay;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Order(Integer.MIN_VALUE + 10)
@Component
class Trace extends OncePerRequestFilter {
  protected void doFilterInternal(
      HttpServletRequest req, HttpServletResponse res, FilterChain chain)
      throws IOException, ServletException {
    String id = UUID.randomUUID().toString();
    res.setHeader("X-Request-ID", id);
    try (var ignored = MDC.putCloseable("requestId", id)) {
      chain.doFilter(req, res);
    }
  }
}
