package in.doserelay;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers
@org.springframework.test.annotation.DirtiesContext
@SpringBootTest(properties="spring.flyway.enabled=true")
@AutoConfigureMockMvc
class FoundationTest {
  @Container @ServiceConnection
  static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:17-alpine");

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
}
