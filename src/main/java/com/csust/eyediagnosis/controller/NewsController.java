package com.csust.eyediagnosis.controller;

import cn.hutool.core.util.RandomUtil;
import cn.hutool.core.util.StrUtil;
import cn.hutool.http.HtmlUtil;
import cn.hutool.json.JSONUtil;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.csust.eyediagnosis.annotation.AuthCheck;
import com.csust.eyediagnosis.common.BaseResponse;
import com.csust.eyediagnosis.common.BatchIdsRequest;
import com.csust.eyediagnosis.common.BatchResultVO;
import com.csust.eyediagnosis.common.ResultUtils;
import com.csust.eyediagnosis.constant.AuthConstant;
import com.csust.eyediagnosis.constant.NewsStatus;
import com.csust.eyediagnosis.exception.BusinessException;
import com.csust.eyediagnosis.exception.ErrorCode;
import com.csust.eyediagnosis.exception.ThrowUtils;
import com.csust.eyediagnosis.manager.FileManager;
import com.csust.eyediagnosis.model.dto.file.UploadPictureDetail;
import com.csust.eyediagnosis.model.dto.news.NewsBatchStatusDTO;
import com.csust.eyediagnosis.model.dto.news.NewsQueryDTO;
import com.csust.eyediagnosis.model.dto.news.NewsUpdateDTO;
import com.csust.eyediagnosis.model.dto.news.NewsUploadDTO;
import com.csust.eyediagnosis.model.entity.News;
import com.csust.eyediagnosis.model.entity.User;
import com.csust.eyediagnosis.model.vo.news.NewsRevisionVO;
import com.csust.eyediagnosis.model.vo.news.NewsVO;
import com.csust.eyediagnosis.service.NewsLifecycleService;
import com.csust.eyediagnosis.service.NewsListCacheService;
import com.csust.eyediagnosis.service.NewsService;
import com.csust.eyediagnosis.service.UserService;
import io.swagger.v3.oas.annotations.Operation;
import org.springframework.beans.BeanUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.util.DigestUtils;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import jakarta.annotation.Resource;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * @ClassNameNewsController
 * @Author钰玟
 * @Date2025/4/23 下午7:19
 * @Version 1.0
 **/
@RestController
@RequestMapping("/news")
//@Api
public class NewsController {

    @Resource
    private NewsService newsService;
    @Resource
    private NewsLifecycleService newsLifecycleService;
    @Resource
    private UserService userService;
    @Resource
    private FileManager fileManager;
    @Resource
    private StringRedisTemplate stringRedisTemplate;
    @Autowired(required = false)
    private NewsListCacheService newsListCacheService;
    /**
     * 获取新闻列表
     * @param newsQueryDTO
     * @return
     */
    @PostMapping("/list/page/vo")
    @Operation(summary ="获取分页新闻列表")
    public BaseResponse<Page<NewsVO>> listNewsVOByPage(@RequestBody NewsQueryDTO newsQueryDTO,
                                                        HttpServletRequest request){
        ThrowUtils.throwIf(newsQueryDTO==null, ErrorCode.PARAMS_ERROR);
        applyVisibilityScope(newsQueryDTO, request);
        clampPaging(newsQueryDTO);
        // 获取分页相关数据
        long current = newsQueryDTO.getCurrent();
        long pageSize = newsQueryDTO.getPageSize();
        //分页查询
        Page<News> newsPage = newsService.page(new Page<>(current,pageSize),
                newsService.getNewsQueryWrapper(newsQueryDTO));
        Page<NewsVO> newsVOPage = new Page<>(current,pageSize,newsPage.getTotal());
        List<NewsVO> newsVOList = newsService.getNewsVOList(newsPage.getRecords());
        newsVOPage.setRecords(newsVOList);
        return ResultUtils.success(newsVOPage);
    }
    @PostMapping("/list/page/vo/cache")
    @Operation(summary ="获取分页新闻列表（缓存版）")
    public BaseResponse<Page<NewsVO>> listNewsVOByPageWithCache(@RequestBody NewsQueryDTO newsQueryDTO,
                                                                HttpServletRequest request){
        ThrowUtils.throwIf(newsQueryDTO==null, ErrorCode.PARAMS_ERROR);
        applyVisibilityScope(newsQueryDTO, request);
        // 先收口再算缓存键：键里带着 pageSize，不收口的话同一页会散成任意多个缓存条目。
        clampPaging(newsQueryDTO);
        // 获取分页相关数据
        long current = newsQueryDTO.getCurrent();
        long pageSize = newsQueryDTO.getPageSize();

        String queryCondition = JSONUtil.toJsonStr(newsQueryDTO);
        if (newsListCacheService != null) {
            NewsListCacheService.CacheReadResult cached = newsListCacheService.getCachedPage(queryCondition);
            if (cached.hit()) {
                return ResultUtils.success(cached.page());
            }
            Page<News> newsPage = newsService.page(new Page<>(current, pageSize),
                    newsService.getNewsQueryWrapper(newsQueryDTO));
            Page<NewsVO> newsVOPage = new Page<>(current, pageSize, newsPage.getTotal());
            newsVOPage.setRecords(newsService.getNewsVOList(newsPage.getRecords()));
            if (cached.redisAvailable()) {
                newsListCacheService.putCachedPage(cached.epoch(), queryCondition, newsVOPage);
            }
            return ResultUtils.success(newsVOPage);
        }

        // 兜底分支（仅供未注入 NewsListCacheService 的纯单测构造使用）
        String redisKey = newsListCacheKey(queryCondition);
        String cacheValue = stringRedisTemplate.opsForValue().get(redisKey);
        if(StrUtil.isNotBlank(cacheValue)){
            //缓存不为空
            Page<NewsVO> cachePage = JSONUtil.toBean(cacheValue, Page.class);
            return ResultUtils.success(cachePage);
        }
        //缓存未命中,查询数据库
        Page<News> newsPage = newsService.page(new Page<>(current,pageSize),
                newsService.getNewsQueryWrapper(newsQueryDTO));
        Page<NewsVO> newsVOPage = new Page<>(current,pageSize,newsPage.getTotal());
        List<NewsVO> newsVOList = newsService.getNewsVOList(newsPage.getRecords());
        newsVOPage.setRecords(newsVOList);
        //4. 缓存至redis
        String toCache = JSONUtil.toJsonStr(newsVOPage);
        int cacheExpireTime = 300 + RandomUtil.randomInt(0,300);//5-10分钟，防止缓存雪崩
        stringRedisTemplate.opsForValue().set(redisKey,toCache,cacheExpireTime, TimeUnit.SECONDS);
        return ResultUtils.success(newsVOPage);
    }
    private static final String NEWS_LIST_CACHE_PREFIX = "diagnosis:listNewsVOByPage ";
    private static final String NEWS_LIST_CACHE_GENERATION = "diagnosis:newsListGeneration";

    /**
     * 列表缓存失效：当注入了 {@link NewsListCacheService} 时，写事务提交后（afterCommit）会自动递增世代；
     * 仅在未装配该服务（如纯 Mockito 控制器单测）时走兼容直连递增。
     */
    private void evictNewsListCache() {
        if (newsListCacheService == null && stringRedisTemplate != null) {
            stringRedisTemplate.opsForValue().increment(NEWS_LIST_CACHE_GENERATION);
        }
    }

    private String newsListCacheKey(String queryCondition) {
        if (newsListCacheService != null) {
            return newsListCacheService.buildCacheKey(queryCondition);
        }
        String generation = stringRedisTemplate.opsForValue().get(NEWS_LIST_CACHE_GENERATION);
        String hashKey = DigestUtils.md5DigestAsHex(
                ((generation == null ? "0" : generation) + ":" + queryCondition).getBytes());
        return NEWS_LIST_CACHE_PREFIX + hashKey;
    }

    /**
     * 公开资讯端点是否由管理员访问。
     *
     * <p>{@code UserService.getLoginUser} 对未登录访客抛 NOT_LOGIN_ERROR，
     * 但 /news/list/page/vo 与 /news/get/{id} 是公开端点，匿名访问必须能拿到
     * 已发布文章。这里把「未登录」折成 false，catch 只吞 NOT_LOGIN_ERROR，
     * 其它业务异常照抛。
     */
    private boolean isAdmin(HttpServletRequest request) {
        if (request == null) {
            return false;
        }
        User loginUser;
        try {
            loginUser = userService.getLoginUser(request);
        } catch (BusinessException exception) {
            if (ErrorCode.NOT_LOGIN_ERROR.getCode() == exception.getCode()) {
                return false;
            }
            throw exception;
        }
        return userService.isAdmin(loginUser);
    }

    /**
     * 按登录用户角色收敛资讯列表的可见范围：
     * 管理员看全部状态（草稿/待审核/下架都要能审核），其余访客只看已发布。
     *
     * <p>客户端传来的 visibleOnly 一律被覆盖，不能靠请求体提权。
     * DTO 参与缓存 key 计算，因此管理员视角与公开视角的缓存天然隔离，
     * 不会把草稿串给匿名访客。
     */
    private void applyVisibilityScope(NewsQueryDTO dto, HttpServletRequest request) {
        dto.setVisibleOnly(!isAdmin(request));
    }

    /**
     * 公开列表的分页收口。
     *
     * <p>{@code current} / {@code pageSize} 都来自请求体且没有注解约束：不设上限时，
     * 一次匿名调用就能把整张表连同逐行作者查询（{@code getNewsVOList} 每行一次 {@code t_user} 查询）拖出来。
     * 上限沿用工作台的 100。
     */
    private static void clampPaging(NewsQueryDTO query) {
        query.setCurrent(Math.max(1, query.getCurrent()));
        query.setPageSize(Math.min(Math.max(1, query.getPageSize()), 100));
    }

    @GetMapping("/get/{id}")
    @Operation(summary ="获取新闻详情")
    public BaseResponse<NewsVO> getNewsVO(@PathVariable("id") Long id, HttpServletRequest request){
        ThrowUtils.throwIf(id<=0, ErrorCode.PARAMS_ERROR);
        News news = newsService.getById(id);
        ThrowUtils.throwIf(news==null, ErrorCode.NOT_FOUND_ERROR);
        // 详情端点同样要挡住草稿/待审核/下架，否则列表过滤可被直接按 id 绕过
        ThrowUtils.throwIf(!isAdmin(request)
                        && !Integer.valueOf(NewsStatus.PUBLIC_VISIBLE).equals(news.getStatus()),
                ErrorCode.NOT_FOUND_ERROR);
        NewsVO newsVO = newsService.getNewsVO(news);
        return ResultUtils.success(newsVO);
    }

    /**
     * 根据id删除新闻
     * @param id id
     * @return  boolean
     */
    @PostMapping("/delete/{id}")
    @Operation(summary ="删除新闻（逻辑删除并留痕）")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    public BaseResponse<Boolean> deleteNews(@PathVariable("id") Long id, HttpServletRequest request){
        ThrowUtils.throwIf(id<=0, ErrorCode.PARAMS_ERROR);
        boolean result = newsLifecycleService.softDelete(id, userService.getLoginUser(request));
        evictNewsListCache();
        return ResultUtils.success(result);
    }

    /**
     * 批量删除资讯：逐条软删并留痕，部分失败如实回执。
     */
    @PostMapping("/delete/batch")
    @Operation(summary ="批量删除资讯（逻辑删除并留痕）")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    public BaseResponse<BatchResultVO> deleteNewsBatch(@RequestBody BatchIdsRequest batchRequest,
                                                       HttpServletRequest request){
        ThrowUtils.throwIf(batchRequest==null, ErrorCode.PARAMS_ERROR);
        BatchResultVO result = newsLifecycleService.softDeleteBatch(
                batchRequest.getIds(), userService.getLoginUser(request));
        evictNewsListCache();
        return ResultUtils.success(result);
    }

    /**
     * 批量改发布状态：逐条按状态迁移表校验，非法迁移的那条不执行。
     */
    @PostMapping("/status/batch")
    @Operation(summary ="批量修改资讯发布状态")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    public BaseResponse<BatchResultVO> changeNewsStatusBatch(@RequestBody NewsBatchStatusDTO statusRequest,
                                                             HttpServletRequest request){
        ThrowUtils.throwIf(statusRequest==null, ErrorCode.PARAMS_ERROR);
        BatchResultVO result = newsLifecycleService.changeStatusBatch(
                statusRequest.getIds(), statusRequest.getStatus(), statusRequest.getNote(),
                userService.getLoginUser(request), statusRequest.getReviewedRevisions());
        evictNewsListCache();
        return ResultUtils.success(result);
    }

    @PostMapping("/uploadAttachment")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    @Operation(summary ="上传新闻图片")//包括封面
    public BaseResponse<String> uploadAttachment(@RequestParam("file") MultipartFile multipartFile, HttpServletRequest request){
        //是否有权限
        ThrowUtils.throwIf(multipartFile==null, ErrorCode.PARAMS_ERROR);
        //上传图片
        User loginUser = userService.getLoginUser(request);
        //用户Id作为每个用户的新闻封面前缀
        String uploadPrefix = String.format("news/%s",loginUser.getId());
        UploadPictureDetail uploadPictureDetail = fileManager.uploadPicture(multipartFile, uploadPrefix);
        String imageUrl = uploadPictureDetail.getUrl();
        return ResultUtils.success(imageUrl);
    }

    @PostMapping("/edit")
    @Operation(summary ="创建或修改新闻")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    public BaseResponse<Long> updateNews(@RequestBody NewsUpdateDTO newsUpdateDTO,
                                         HttpServletRequest request){
        //查看是否为空
        if (newsUpdateDTO == null) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR);
        }
        // 唯一构造入口：封面 coverImage→coverImg 的显式映射在方法内完成
        News news = buildNewsForEdit(newsUpdateDTO);
        //设置摘要：前置校验正文，非法正文返回业务错误码而非 500
        String summary = buildSummary(newsUpdateDTO.getContent());
        news.setSummary(summary);
        news.setEditTime(new java.util.Date());
        // 生命周期 module 承担：创建（id 为空）、状态迁移校验、审核人/时间、
        // 更新、审计留痕。编辑页的「保存草稿 / 发布」按钮会一并送 status；
        // note（审核意见/下架原因）可选透传。返回落库后的 id，供新增后回填路由。
        Long newsId = newsLifecycleService.applyEdit(
                news, userService.getLoginUser(request), newsUpdateDTO.getNote(), newsUpdateDTO.getReviewedRevisionNo());
        ThrowUtils.throwIf(newsId == null, ErrorCode.OPERATION_ERROR);
        evictNewsListCache();
        return ResultUtils.success(newsId);
    }

    /**
     * 由正文生成摘要（取「去除 HTML 标签后」的前 30 个可见字符）。
     * 处理顺序：剥完整标签 → 去掉尾部半截标签残片 → 实体反转义 → 连续空白压成一个空格。
     * 长度守卫按可见文本判定，非法正文统一抛 PARAMS_ERROR 业务异常并给出可读文案，
     * 避免 null 触发 NPE、短正文触发 StringIndexOutOfBoundsException 而被抛成 500。
     * 纯文本正文（无标签、无实体、无连续空白）处理后与原文逐字相同，摘要仍等于正文前 30 字。
     *
     * <p>前后端口径契约：长度守卫与剥标签都在后端完成，前端（{@code web/} 的
     * {@code newsContentValid}、Vue 编辑页）不再需要按 HTML 长度猜测 30 字，
     * 只需保证正文非空即可；不足 30 字由后端返回上述业务错误码。前端若要调整守卫另开改动。
     * 包级可见静态方法，便于纯 JUnit 单测直接钉住校验契约。
     */
    static String buildSummary(String content) {
        if (content == null || content.trim().isEmpty()) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "正文不能为空");
        }
        String visible = toVisibleText(content);
        if (visible.length() < 30) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "正文至少 30 字（按去除标签后的文字计）");
        }
        return visible.substring(0, 30);
    }

    /**
     * 正文 → 可见文本：剥 HTML 标签、反转义实体、压缩空白。
     *
     * <p>cleanHtmlTag 只处理闭合的完整标签；若正文被截断在标签中间（如以 {@code <p}、
     * {@code </di} 收尾），末尾会残留半截标签，这里单独去掉：从最后一个 {@code <} 起
     * 若其后没有 {@code >} 且是字母起始的标签名，则视为未完成标签并截掉。用线性扫描而非
     * 嵌套量词正则，避免回溯型 ReDoS，也不会把正文里的字面量 {@code 1 < 3}、{@code <3} 吞掉。
     *
     * <p>实体反转义放在剥标签之后：{@code &lt;p&gt;} 还原为字面的 {@code <p>} 文本，
     * 不会被当作标签吃掉；正文里的 {@code &lt;3} 还原为 {@code <3} 也保持字面量。
     */
    private static String toVisibleText(String content) {
        String text = HtmlUtil.cleanHtmlTag(content);
        text = stripTrailingIncompleteTag(text);
        text = HtmlUtil.unescape(text);
        // 含 NBSP（&nbsp; 反转义产物，U+00A0）等空白：连续空白压成一个普通空格，并去掉首尾空白。
        // Java 的 \s 默认不含 NBSP，故显式列入；单个线性量词，无回溯型 ReDoS 风险。
        return text.replaceAll("[\\s\\u00A0]+", " ").trim();
    }

    /** 去掉收尾处未闭合的半截标签残片（{@code <p}、{@code </}、{@code <di} 等）。 */
    private static String stripTrailingIncompleteTag(String text) {
        int lastLt = text.lastIndexOf('<');
        if (lastLt < 0 || text.indexOf('>', lastLt) >= 0) {
            return text;
        }
        String tail = text.substring(lastLt);
        // HTML 标签名必须以字母开头，故只认「< + 可选 / + 字母起始的标签名」；
        // "<3"、"< 3" 这类字面量尖括号不匹配，避免被当成未闭合标签误删。
        if (tail.matches("</?[A-Za-z][A-Za-z0-9]*")) {
            return text.substring(0, lastLt);
        }
        return text;
    }

    /**
     * 编辑通道的 DTO→实体构造入口。
     * BeanUtils 按属性名拷贝 title/content/status/id 等同名字段；
     * DTO 的 note（审核意见）不是实体字段，BeanUtils 会忽略，由调用方单独透传。
     * 封面字段名不一致（DTO: coverImage / 实体: coverImg），BeanUtils 拷不过去，需显式映射。
     * coverImage 非 null（含空串）时写入 coverImg —— 空串会进 UPDATE SET = 清除封面；
     * 为 null（字段缺席）时 coverImg 保持 null，MP 的 NOT_NULL 策略跳过 = 不动库中原封面。
     * public 以便编辑通道的构造契约可被跨包单测（如 NewsStatusExposureTest）直接钉住。
     */
    public static News buildNewsForEdit(NewsUpdateDTO dto) {
        News news = new News();
        BeanUtils.copyProperties(dto, news);
        if (dto.getCoverImage() != null) {
            news.setCoverImg(dto.getCoverImage());
        }
        return news;
    }

    @PostMapping("/uploadCover")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    @Operation(summary ="上传新闻图片封面")
    public BaseResponse<String> uploadCoverImage(@RequestParam("file") MultipartFile multipartFile,
                                                 NewsUploadDTO newsUploadDTO, HttpServletRequest request){
        User loginUser = userService.getLoginUser(request);
        String ImageUrl = newsService.uploadCoverImage(multipartFile,newsUploadDTO,loginUser);
        // 封面是列表 VO 的字段，改完必须让缓存版列表失效，否则旧封面会留到 TTL 到期
        evictNewsListCache();
        return ResultUtils.success(ImageUrl);
    }

    @PostMapping("/from-candidate/{candidateId}")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    @Operation(summary ="基于精选候选创建资讯草稿/待审核条目")
    public BaseResponse<Long> createFromCandidate(
            @PathVariable("candidateId") Long candidateId,
            @RequestParam(value = "submitForReview", defaultValue = "false") boolean submitForReview,
            HttpServletRequest request) {
        ThrowUtils.throwIf(candidateId == null || candidateId <= 0, ErrorCode.PARAMS_ERROR);
        Long newsId = newsLifecycleService.createDraftFromCandidate(
                candidateId, userService.getLoginUser(request), submitForReview);
        return ResultUtils.success(newsId);
    }

    @GetMapping("/{id}/revisions")
    @AuthCheck(mustRole = AuthConstant.ADMIN_ROLE)
    @Operation(summary ="获取资讯不可变内容修订列表")
    public BaseResponse<List<NewsRevisionVO>> listNewsRevisions(@PathVariable("id") Long id) {
        ThrowUtils.throwIf(id == null || id <= 0, ErrorCode.PARAMS_ERROR);
        return ResultUtils.success(newsLifecycleService.listRevisions(id));
    }
}
