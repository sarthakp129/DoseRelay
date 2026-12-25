package in.doserelay;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@org.springframework.test.annotation.DirtiesContext
@SpringBootTest(properties = "spring.flyway.enabled=true")
@AutoConfigureMockMvc
class FoundationTest {
  @Container @ServiceConnection
  static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine");

  @Test
  void migrationCreatesQueryableClinics(@Autowired JdbcTemplate jdbc) {
    assertThat(jdbc.queryForObject("SELECT count(*) FROM clinics", Long.class)).isZero();
  }

  @Test
  void publicHealthHidesDetails(@Autowired MockMvc mvc) throws Exception {
    mvc.perform(get("/api/v1/ops/health"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("UP"))
        .andExpect(jsonPath("$.components").doesNotExist());
    mvc.perform(get("/api/v1/ops/env")).andExpect(status().isNotFound());
  }

  @Test
  void secureHeadersAndCorrelation(@Autowired MockMvc mvc) throws Exception {
    mvc.perform(get("/api/v1/csrf").secure(true).header("X-Request-ID", "demo-23"))
        .andExpect(header().string("X-Request-ID", "demo-23"))
        .andExpect(header().exists("Strict-Transport-Security"))
        .andExpect(header().exists("Content-Security-Policy"))
        .andExpect(header().string("X-Content-Type-Options", "nosniff"));
    mvc.perform(get("/api/v1/csrf").header("X-Request-ID", "bad id"))
        .andExpect(
            header().string("X-Request-ID", org.hamcrest.Matchers.matchesPattern("[a-f0-9-]{36}")));
  }

  @Test
  void dataErrorsUseSafeProblemDetails() throws Exception {
    var mvc =
        org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(
                new FailureFixture())
            .setControllerAdvice(new Errors())
            .build();
    for (int code : new int[] {409, 503}) {
      mvc.perform(get("/failure/" + code))
          .andExpect(status().is(code))
          .andExpect(jsonPath("$.status").value(code))
          .andExpect(jsonPath("$.title").exists())
          .andExpect(jsonPath("$.detail").doesNotExist());
    }
  }

  @org.springframework.web.bind.annotation.RestController
  class FailureFixture {
    @org.springframework.web.bind.annotation.GetMapping("/failure/{code}")
    void fail(@org.springframework.web.bind.annotation.PathVariable int code) {
      if (code == 409) throw new org.springframework.dao.DuplicateKeyException("private");
      throw new org.springframework.jdbc.CannotGetJdbcConnectionException("private");
    }
  }
}
