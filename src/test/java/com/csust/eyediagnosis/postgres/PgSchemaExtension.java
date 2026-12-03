package com.csust.eyediagnosis.postgres;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.extension.BeforeAllCallback;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * 让每个 PostgreSQL 门禁套件都能独立成立。
 *
 * <p>此前 {@code iris_it} 的 schema 由 {@code PgPersistenceIntegrationTest} 的 Spring
 * 上下文跑 Flyway 建出来，另外三个套件假设它已经存在。Surefire 默认
 * {@code runOrder=filesystem}，类文件顺序随编译顺序漂移：一旦 Privilege / VectorStore /
 * DiagnosisTask 排在 Persistence 之前，它们就会在 schema 还不存在时断言，报
 * 「relation ... does not exist」。这不是逻辑回归，是执行顺序依赖——同一个 base 上的
 * 前一个 PR 是绿的，只因 class 文件顺序恰好相反。
 *
 * <p>本扩展在套件开始前用迁移账号跑一次真实 PG 迁移线，配置与
 * {@code application.yml} 的 {@code spring.flyway} 一致（{@code classpath:db/postgresql}
 * + {@code diagnosis} 账本 + {@code createSchemas}）。Flyway 幂等，因此与 Spring 上下文
 * 里那次迁移不冲突，各套件也不再依赖彼此的先后。
 *
 * <p>迁移账号需要 DDL 权限，应用账号没有——所以这里用 {@code PG_IT_MIGRATOR_USER}，
 * 而不是各套件默认的 {@code PG_IT_APP_USER}。
 */
public class PgSchemaExtension implements BeforeAllCallback {

    private static final Object LOCK = new Object();
    private static boolean migrated;

    @Override
    public void beforeAll(ExtensionContext context) {
        String url = env("PG_IT_URL");
        if (url == null || url.isBlank()) {
            // 没设门槛变量时由各套件自己的 Assumption 跳过，这里不动库。
            return;
        }
        synchronized (LOCK) {
            if (migrated) {
                return;
            }
            var dataSource = new DriverManagerDataSource(
                    url,
                    envOrDefault("PG_IT_MIGRATOR_USER", "iris_migrator"),
                    env("PG_IT_MIGRATOR_PASSWORD"));
            Flyway.configure()
                    .dataSource(dataSource)
                    .locations("classpath:db/postgresql")
                    .schemas("diagnosis")
                    .defaultSchema("diagnosis")
                    .createSchemas(true)
                    .load()
                    .migrate();
            migrated = true;
        }
    }

    private static String env(String name) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? null : value;
    }

    private static String envOrDefault(String name, String fallback) {
        String value = env(name);
        return value == null ? fallback : value;
    }
}
