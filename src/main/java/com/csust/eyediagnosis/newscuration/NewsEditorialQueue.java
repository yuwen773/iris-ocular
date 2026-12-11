package com.csust.eyediagnosis.newscuration;

import com.csust.eyediagnosis.constant.NewsStatus;
import org.springframework.jdbc.core.JdbcTemplate;

final class NewsEditorialQueue {

    static final int LIMIT = 10;

    private NewsEditorialQueue() {
    }

    static String lockAndReadPause(JdbcTemplate jdbc) {
        return jdbc.queryForObject("""
                SELECT pauseReason FROM t_news_curation_batch_control WHERE id = 1 FOR UPDATE
                """, String.class);
    }

    static int pending(JdbcTemplate jdbc) {
        return jdbc.queryForObject("""
                SELECT count(*)
                FROM t_news_curation_candidate c
                WHERE c.contentType IS NOT NULL AND c.status = 'CURATED_NEEDS_REVIEW'
                  AND c.supersededAt IS NULL
                  AND (
                      EXISTS (SELECT 1 FROM t_news n WHERE n.curationCandidateId = c.id
                              AND n.isDelete = 0 AND n.status IN (?, ?))
                      OR NOT EXISTS (SELECT 1 FROM t_news n WHERE n.curationCandidateId = c.id)
                  )
                """, Integer.class, NewsStatus.DRAFT, NewsStatus.PENDING_REVIEW);
    }
}
