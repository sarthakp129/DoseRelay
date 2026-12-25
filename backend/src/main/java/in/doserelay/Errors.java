package in.doserelay;

import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.slf4j.MDC;
import org.springframework.dao.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

@RestControllerAdvice
class Errors extends ResponseEntityExceptionHandler {
  static ProblemDetail problem(HttpStatusCode status) {
    var body = ProblemDetail.forStatus(status);
    body.setProperty("requestId", MDC.get("requestId"));
    return body;
  }

  // Filters run outside MVC. Use the same safe fields and no raw exception text.
  static void write(HttpServletResponse response, int status) throws IOException {
    response.setStatus(status);
    response.setContentType("application/problem+json");
    String title = HttpStatus.valueOf(status).getReasonPhrase();
    response
        .getWriter()
        .write(
            "{\"type\":\"about:blank\",\"title\":\""
                + title
                + "\",\"status\":"
                + status
                + ",\"requestId\":\""
                + MDC.get("requestId")
                + "\"}");
  }

  @Override
  protected ResponseEntity<Object> handleExceptionInternal(
      Exception ex, Object body, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
    return super.handleExceptionInternal(ex, problem(status), headers, status, request);
  }

  @ExceptionHandler(DuplicateKeyException.class)
  ProblemDetail duplicate() {
    return problem(HttpStatus.CONFLICT);
  }

  @ExceptionHandler({
    TransientDataAccessException.class,
    org.springframework.transaction.CannotCreateTransactionException.class,
    org.springframework.jdbc.CannotGetJdbcConnectionException.class
  })
  ProblemDetail unavailable() {
    return problem(HttpStatus.SERVICE_UNAVAILABLE);
  }
}
