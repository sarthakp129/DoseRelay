package in.doserelay;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@org.springframework.scheduling.annotation.EnableScheduling
@SpringBootApplication
public class DoseRelayApplication {
  public static void main(String[] args) {
    var context = SpringApplication.run(DoseRelayApplication.class, args);
    if (context.getEnvironment().matchesProfiles("migrate")) context.close();
  }
}
