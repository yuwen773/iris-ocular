package com.csust.eyediagnosis.newsworkbench;

import com.csust.eyediagnosis.annotation.AuthCheck;
import com.csust.eyediagnosis.common.BaseResponse;
import com.csust.eyediagnosis.common.ResultUtils;
import com.csust.eyediagnosis.constant.AuthConstant;
import com.csust.eyediagnosis.newscuration.NewsCurationDailyBatch;
import com.csust.eyediagnosis.service.UserService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/admin/news-workbench/daily-curation")
@RequiredArgsConstructor
public class NewsCurationBatchController {

    private final NewsCurationDailyBatch batch;
    private final UserService users;

    @GetMapping
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    public BaseResponse<NewsCurationDailyBatch.Status> status(HttpServletRequest request) {
        return ResultUtils.success(batch.status(users.getLoginUser(request)));
    }

    @PostMapping("/pause")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    public BaseResponse<NewsCurationDailyBatch.Status> pause(HttpServletRequest request) {
        return ResultUtils.success(batch.setPaused(true, users.getLoginUser(request)));
    }

    @PostMapping("/resume")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    public BaseResponse<NewsCurationDailyBatch.Status> resume(HttpServletRequest request) {
        return ResultUtils.success(batch.setPaused(false, users.getLoginUser(request)));
    }
}
