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
}
