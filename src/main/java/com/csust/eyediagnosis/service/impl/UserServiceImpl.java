package com.csust.eyediagnosis.service.impl;

import cn.hutool.core.bean.BeanUtil;
import cn.hutool.core.collection.CollUtil;
import cn.hutool.core.util.ObjUtil;
import cn.hutool.core.util.StrUtil;
import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.csust.eyediagnosis.common.BatchResultVO;
import com.csust.eyediagnosis.constant.AuthConstant;
import com.csust.eyediagnosis.constant.MiniAppConstant;
import com.csust.eyediagnosis.constant.UserConstant;
import com.csust.eyediagnosis.exception.BusinessException;
import com.csust.eyediagnosis.exception.ErrorCode;
import com.csust.eyediagnosis.exception.ThrowUtils;
import com.csust.eyediagnosis.common.LogAnonymizer;
import com.csust.eyediagnosis.manager.FileManager;
import com.csust.eyediagnosis.mapper.DiagnosisMapper;
import com.csust.eyediagnosis.mapper.UserMapper;
import com.csust.eyediagnosis.model.enums.UserRole;
import com.csust.eyediagnosis.model.dto.diagnosis.DiagnosisReexamineDTO;
import com.csust.eyediagnosis.model.dto.file.UploadPictureDetail;
import com.csust.eyediagnosis.model.dto.user.UserEditDTO;
import com.csust.eyediagnosis.model.dto.user.UserQueryDTO;
import com.csust.eyediagnosis.model.dto.user.UserUpdateDTO;
import com.csust.eyediagnosis.model.entity.Diagnosis;
import com.csust.eyediagnosis.model.entity.User;
import com.csust.eyediagnosis.model.vo.user.LoginUserVO;
import com.csust.eyediagnosis.model.vo.user.UserVO;
import com.csust.eyediagnosis.security.PasswordService;
import com.csust.eyediagnosis.service.UserService;
import com.csust.eyediagnosis.utils.DateRanges;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.BeanUtils;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import jakarta.annotation.Resource;
import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static com.csust.eyediagnosis.constant.FileConstant.PICTURE_FAIL_UPLOAD;
import static com.csust.eyediagnosis.constant.OrderConstant.ASC;
import static com.csust.eyediagnosis.constant.ReexamineConstant.REEXAMINE_STATUS_WAITING;
import static com.csust.eyediagnosis.constant.UserConstant.*;

/**
* @author 钰玟
* @description 针对表【t_user(用户)】的数据库操作Service实现
* @createDate 2025-04-12 15:23:32
*/

@Service
@Slf4j
public class UserServiceImpl extends ServiceImpl<UserMapper, User>
    implements UserService {

    @Resource
    private FileManager fileManager;
    @Resource
    private DiagnosisMapper diagnosisMapper;
    @Resource
    private PasswordService passwordService;
    /** 用户删除后的扇出擦除（手工构造的单测里可为 null，退回仅清理判读影像）。 */
    @Resource
    private com.csust.eyediagnosis.service.PatientErasureService patientErasureService;

    /** 登录失败限流：同账号连续失败达阈值后锁定一段时间（进程内计数，多实例部署由网关层补限流）。 */
    private final java.util.concurrent.ConcurrentHashMap<String, long[]> loginFailures =
            new java.util.concurrent.ConcurrentHashMap<>();
    private static final int LOGIN_MAX_FAILURES = 5;
    private static final long LOGIN_LOCK_MILLIS = 15 * 60 * 1000L;

    private void checkLoginLocked(String userAccount) {
        long[] state = loginFailures.get(userAccount);
        if (state != null && state[0] >= LOGIN_MAX_FAILURES) {
            if (System.currentTimeMillis() < state[1]) {
                throw new BusinessException(ErrorCode.FORBIDDEN_ERROR, "登录尝试过多，请稍后再试");
            }
            loginFailures.remove(userAccount, state);
        }
    }

    private void recordLoginFailure(String userAccount) {
        loginFailures.compute(userAccount, (key, state) -> {
            long now = System.currentTimeMillis();
            if (state == null || (state[1] != 0 && now >= state[1])) {
                return new long[]{1, 0};
            }
            state[0]++;
            if (state[0] >= LOGIN_MAX_FAILURES) {
                state[1] = now + LOGIN_LOCK_MILLIS;
            }
            return state;
        });
    }
    /** 头像预签名（fileManager 手工装配缺席时原样返回，兼容纯单测装配）。 */
    private String presignAvatar(String storedAvatar) {
        return fileManager == null ? storedAvatar
                : fileManager.presignedViewUrl(storedAvatar, java.time.Duration.ofHours(24));
    }

    /**
     * 用户注册
     *
     * @param userAccount   用户账户
     * @param userPassword  用户密码
     * @param checkPassword 校验密码
     * @return 新用户 id
     */
    @Override
    public long userRegister(String userAccount, String userPassword, String checkPassword) {
        //1. 数据校验
        if(StrUtil.hasBlank(userAccount,userPassword,checkPassword)){
            // 是否有空格
            throw new BusinessException(ErrorCode.PARAMS_ERROR, UserConstant.PARAMS_IS_NULL);
        }
        if(userAccount.length()<UserConstant.ACCOUNT_MIN_LENGTH ){
            // 账户是否符合 长度要求
            throw new BusinessException(ErrorCode.PARAMS_ERROR,ACCOUNT_IS_SHORT);
        }
        if(userPassword.length() <PASSWORD_MIN_LENGTH || checkPassword.length()<UserConstant.PASSWORD_MIN_LENGTH){
            // 密码是否符合 长度要求
            throw new BusinessException(ErrorCode.PARAMS_ERROR,PASSWORD_IS_SHORT);
        }
        if (userPassword.length() > 72) {
            // BCrypt 只吃前 72 字节：收下更长口令会让「后半段不同」被误判为同口令
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "密码过长");
        }
        if(!userPassword.equals(checkPassword)){
            //两次密码不一致
            throw new BusinessException(ErrorCode.PARAMS_ERROR,DOUBLE_PASSWORD_NOT_EQUAL);
        }
        //2. 判断 用户名是否唯一
        QueryWrapper<User> queryWrapper = new QueryWrapper<>();
        queryWrapper.eq("userAccount",userAccount);
        Long accountNum = this.getBaseMapper().selectCount(queryWrapper);
        if(accountNum>0){
            throw new BusinessException(ErrorCode.PARAMS_ERROR,ACCOUNT_REPEATED);
        }
        //3. 加密 数据（BCrypt cost 12）
        String encryptPassword = passwordService.encode(userPassword);

        //4. 注册该用户(插入数据)
        User user = new User();
        user.setUserAccount(userAccount);
        user.setUserPassword(encryptPassword);
        user.setUserName("无名");
        user.setUserRole(UserRole.USER.getValue());
        boolean saveResult = this.save(user);
        // 判断是否 注册成功
        if(!saveResult){
            throw new BusinessException(ErrorCode.SYSTEM_ERROR,FAIL_REGISTER);
        }
        return user.getId();
    }
    /**
     * 用户登录
     * @param userAccount 登录账号
     * @param userPassword 登录密码
     * @return VO对象 (脱敏后的对象)
     */
    @Override
    public LoginUserVO userLogin(String userAccount, String userPassword, HttpServletRequest request) {
        //1. 数据校验
        if(StrUtil.hasBlank(userAccount,userPassword)){
            throw new BusinessException(ErrorCode.PARAMS_ERROR, UserConstant.PARAMS_IS_NULL);
        }
        if(userAccount.length()<UserConstant.ACCOUNT_MIN_LENGTH){
            throw new BusinessException(ErrorCode.PARAMS_ERROR,ACCOUNT_ERROR);
        }
        if(userPassword.length() <PASSWORD_MIN_LENGTH){
            throw new BusinessException(ErrorCode.PARAMS_ERROR,PASSWORD_ERROR);
        }
        if (userPassword.length() > 72) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "密码过长");
        }
        checkLoginLocked(userAccount);
        QueryWrapper<User> queryWrapper = new QueryWrapper<>();
        queryWrapper.eq("userAccount",userAccount);
        User user = this.getBaseMapper().selectOne(queryWrapper);
        if (user == null) {
            recordLoginFailure(userAccount);
            log.info("user login failed, userAccount cannot match userPassword");
            throw new BusinessException(ErrorCode.PARAMS_ERROR, FAIL_LOGIN);
        }
        // 校验密码：支持 BCrypt 与 legacy MD5
        PasswordService.PasswordVerification verification =
                passwordService.verify(userPassword, user.getUserPassword());
        if (!verification.matches()) {
            recordLoginFailure(userAccount);
            log.info("user login failed, userAccount cannot match userPassword");
            throw new BusinessException(ErrorCode.PARAMS_ERROR, FAIL_LOGIN);
        }
        loginFailures.remove(userAccount);
        // 封禁账号禁止登录（账号保留但不允许建立会话）
        if (AuthConstant.isBanned(user.getUserRole())) {
            throw new BusinessException(ErrorCode.FORBIDDEN_ERROR, "账号已被封禁");
        }
        // legacy MD5 命中后即时升级为 BCrypt
        if (verification.needsUpgrade()) {
            User passwordUpgrade = new User();
            passwordUpgrade.setId(user.getId());
            passwordUpgrade.setUserPassword(passwordService.encode(userPassword));
            this.updateById(passwordUpgrade);
        }
        // 记录用户的登录状态：先轮换会话标识，避免登录前后沿用同一 SessionId。
        request.getSession(true);
        request.changeSessionId();
        // 会话只存 userId：存整份 User 会把密码哈希带进 Redis 会话存储，
        // 且角色快照会陈旧。每次读都回查库取最新状态（见 getLoginUser）。
        request.getSession().setAttribute(USER_LOGIN_STATE, user.getId());
        return this.getLoginUserVO(user);
    }

    /**
     * 获取当前登录用户
     * @param request 请求
     * @return 用户
     */
    @Override
    public User getLoginUser(HttpServletRequest request) {
        // 小程序通道：令牌过滤器已把 t_user.id 放进请求属性。属性不存在时行为与原来完全一致，
        // web/ 端仍走下面的 Cookie 会话分支。
        Object tokenUserId = request.getAttribute(MiniAppConstant.REQUEST_ATTR_USER_ID);
        if (tokenUserId instanceof Long userId) {
            User tokenUser = this.getById(userId);
            if (tokenUser == null) {
                throw new BusinessException(ErrorCode.NOT_LOGIN_ERROR);
            }
            if (isBanned(tokenUser)) {
                throw new BusinessException(ErrorCode.NOT_LOGIN_ERROR, "账号已被封禁");
            }
            return tokenUser;
        }
        // 先判断是否登录：匿名请求不创建新会话
        jakarta.servlet.http.HttpSession session = request.getSession(false);
        if (session == null) {
            throw new BusinessException(ErrorCode.NOT_LOGIN_ERROR);
        }
        Object userObj = session.getAttribute(USER_LOGIN_STATE);
        // 新存量为 Long userId；存量会话里的旧 User 只取 id 过渡，其余字段一律回查库
        Long sessionUserId = userObj instanceof Long id ? id
                : userObj instanceof User legacy ? legacy.getId() : null;
        if (sessionUserId == null) {
            throw new BusinessException(ErrorCode.NOT_LOGIN_ERROR);
        }
        User currentUser = this.getById(sessionUserId);
        if (currentUser == null) {
            throw new BusinessException(ErrorCode.NOT_LOGIN_ERROR);
        }
        if (isBanned(currentUser)) {
            session.invalidate();
            throw new BusinessException(ErrorCode.NOT_LOGIN_ERROR, "账号已被封禁");
        }
        return currentUser;
    }

    @Override
    public boolean isAccountActive(Long userId) {
        if (userId == null) {
            return false;
        }
        User user = this.getById(userId);
        return user != null && !isBanned(user);
    }

    /** 封禁判据在 {@link AuthConstant#isBanned(String)}，这里只补 null 判断。 */
    private static boolean isBanned(User user) {
        return user != null && AuthConstant.isBanned(user.getUserRole());
    }

    /**
     * 获取脱敏的已登录用户信息
     * @param user 用户
     * @return 脱敏对象
     */
    @Override
    public LoginUserVO getLoginUserVO(User user) {
        if(user == null){
            return null;
        }
        LoginUserVO loginUserVO = new LoginUserVO();
        BeanUtil.copyProperties(user,loginUserVO);
        loginUserVO.setUserAvatar(presignAvatar(user.getUserAvatar()));
        return loginUserVO;
    }

    @Override
    public Boolean userLogout(HttpServletRequest request) {
        //先判断是否登录：匿名请求不创建新会话
        jakarta.servlet.http.HttpSession session = request.getSession(false);
        if (session == null || session.getAttribute(USER_LOGIN_STATE) == null) {
            throw new BusinessException(ErrorCode.NOT_LOGIN_ERROR,NO_LOGIN);
        }
        // 退出登录销毁整个会话容器，而不是只移除登录属性
        session.invalidate();
        return Boolean.TRUE;
    }
    /**
     * 获取user vo
     * @param user user
     * @return userVO
     */
    @Override
    public UserVO getUserVO(User user) {
        if(user == null){
            return null;
        }
        UserVO userVO = new UserVO();
        BeanUtil.copyProperties(user,userVO);
        userVO.setUserAvatar(presignAvatar(user.getUserAvatar()));
        return userVO;
    }
    /**
     * 获取user列表
     * @param userList 列表
     * @return VO列表
     */
    @Override
    public List<UserVO> getUserVOList(List<User> userList) {
        if(CollUtil.isEmpty(userList)){
            return new ArrayList<>();
        }
        //使用流转换
//        return userList.stream().map(user -> {
//            UserVO userVO = new UserVO();
//            BeanUtil.copyProperties(user,userVO);
//            return userVO;
//        }).collect(Collectors.toList());

        //直接调用方法
        return userList.stream().map(this::getUserVO).collect(Collectors.toList());
    }

    /**
     * 列表排序字段白名单。
     *
     * <p>排序字段是从请求体里来的字符串，直接拼进 ORDER BY 等于把 SQL 片段
     * 交给客户端。这里只认这五个列名，其余一律忽略（退化为默认排序）。
     */
    private static final Set<String> USER_SORT_FIELDS = Set.of(
            "id", "userAccount", "userName", "userRole", "createTime");

    @Override
    public QueryWrapper<User> getUserQueryWrapper(UserQueryDTO userQueryDTO) {
        if(userQueryDTO == null) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, UserConstant.PARAMS_IS_NULL);
        }
        //提取查询的字段
        Long userId = userQueryDTO.getId();
        String userAccount = userQueryDTO.getUserAccount();
        String userName = userQueryDTO.getUserName();
        String userProfile = userQueryDTO.getUserProfile();
        String userRole = userQueryDTO.getUserRole();
        String sortField = userQueryDTO.getSortField();
        String sortOrder = userQueryDTO.getSortOrder();
        //构建query对象
        QueryWrapper<User> queryWrapper = new QueryWrapper<>();
        queryWrapper.eq(ObjUtil.isNotNull(userId),"id",userId);
        // 角色筛选：管理端要能一眼分开「管理员 / 普通用户 / 已封禁」，
        // 这一条以前是被注释掉的，接口收了参数却从不生效。
        queryWrapper.eq(StrUtil.isNotBlank(userRole),"userRole",userRole);
        queryWrapper.like(StrUtil.isNotBlank(userAccount),"userAccount",userAccount);
        queryWrapper.like(StrUtil.isNotBlank(userName),"userName",userName);
        queryWrapper.like(StrUtil.isNotBlank(userProfile),"userProfile",userProfile);
        // 注册时间区间
        queryWrapper.ge(DateRanges.start(userQueryDTO.getStartDate()) != null,"createTime",
                DateRanges.start(userQueryDTO.getStartDate()));
        queryWrapper.le(DateRanges.end(userQueryDTO.getEndDate()) != null,"createTime",
                DateRanges.end(userQueryDTO.getEndDate()));
        // 排序字段走白名单；未指定时默认按注册时间倒序（管理端最先看最新的人）
        String safeSortField = StrUtil.isNotBlank(sortField) && USER_SORT_FIELDS.contains(sortField)
                ? sortField : null;
        if (safeSortField != null) {
            queryWrapper.orderBy(true, ASC.equals(sortOrder), safeSortField);
        } else {
            queryWrapper.orderByDesc("createTime");
        }
        //返回query
        return queryWrapper;
    }

    @Override
    public boolean isAdmin(User user) {

            return user != null && UserRole.ADMIN.getValue().equals(user.getUserRole());

    }

    /**
     * 上传用户头像
     * @param multipartFile  文件
     * @param userEditDTO userDTO
     * @param loginUser 当前用户
     * @return
     */
    @Override
    public UserVO uploadUserAvatar(MultipartFile multipartFile, UserEditDTO userEditDTO, User loginUser) {
        //是否有权限
        ThrowUtils.throwIf(loginUser==null, ErrorCode.NO_AUTH_ERROR);
        //上传图片
        //用户Id作为每个用户的图库前缀
        String uploadPrefix = String.format("private/%s",loginUser.getId());
        UploadPictureDetail uploadPictureDetail = fileManager.uploadPicture(multipartFile, uploadPrefix);
        // 库里存对象 key（对外读时换预签名），不再存永久裸地址
        String avatarUrl = uploadPictureDetail.getObjectKey();
        User user = new User();
        user.setId(loginUser.getId());
        user.setUserAvatar(avatarUrl);
        //更新
        int result;
        try {
            result = this.baseMapper.updateById(user);
        } catch (RuntimeException e) {
            // 头像对象已写进 COS，这一行却没更新成：先回读确认数据库没引用它再删，
            // 否则它就是 public/ 下一个没人认领的孤儿（只读审计能列出来，但没人会去删）。
            discardUnreferencedAvatar(loginUser.getId(), avatarUrl, uploadPictureDetail.getObjectKey());
            throw e;
        }
        if (result < 1) {
            discardUnreferencedAvatar(loginUser.getId(), avatarUrl, uploadPictureDetail.getObjectKey());
        }
        //从数据库中获取用户信息
        User updateUser = this.getById(loginUser.getId());
        //插入/更新
        ThrowUtils.throwIf(result<0,ErrorCode.OPERATION_ERROR,PICTURE_FAIL_UPLOAD);
        UserVO userVO = new UserVO();
        BeanUtils.copyProperties(updateUser,userVO);
        userVO.setUserAvatar(presignAvatar(updateUser.getUserAvatar()));
        return userVO;
    }

    /**
     * 头像更新失败时，清掉「刚上传、但用户行没有引用」的那一份对象。
     *
     * <p>判据是回读数据库，不是「刚才失败了」：{@code updateById} 成功、随后查询抛错时，
     * 用户行已经指向这份头像，删它就是把正在用的头像删了。
     */
    private void discardUnreferencedAvatar(Long userId, String avatarUrl, String objectKey) {
        if (userId == null || objectKey == null) {
            return;
        }
        try {
            User current = this.getById(userId);
            if (current != null && avatarUrl != null && avatarUrl.equals(current.getUserAvatar())) {
                return;
            }
            // deleteUploadedPictureQuietly 内部吞掉异常：清理失败不能替换成原始失败
            fileManager.deleteUploadedPictureQuietly(objectKey);
            log.info("头像更新未生效，已清理本次上传的对象: objectKeyHash={}", LogAnonymizer.objectKey(objectKey));
        } catch (Exception e) {
            log.warn("头像更新失败后清理对象失败: objectKeyHash={}", LogAnonymizer.objectKey(objectKey), e);
        }
    }
    /**
     * 用户申请复诊
     * @param diagnosisReexamineDTO 复诊信息
     * @param loginUser 当前用户
     */
    @Override
    public int reexamineDiagnosis(DiagnosisReexamineDTO diagnosisReexamineDTO, User loginUser) {
        ThrowUtils.throwIf(diagnosisReexamineDTO.getId()<=0,ErrorCode.PARAMS_ERROR);
        Diagnosis diagnosis = diagnosisMapper.selectById(diagnosisReexamineDTO.getId());
        if(!diagnosis.getUserId().equals(loginUser.getId())){
            throw new BusinessException(ErrorCode.NO_AUTH_ERROR);
        }
        diagnosis.setReexamineStatus(REEXAMINE_STATUS_WAITING);
        return  diagnosisMapper.updateById(diagnosis);

    }

    @Override
    public boolean updateOwnProfile(UserEditDTO input, User loginUser) {
        ThrowUtils.throwIf(loginUser == null || loginUser.getId() == null, ErrorCode.NO_AUTH_ERROR);
        ThrowUtils.throwIf(input == null, ErrorCode.PARAMS_ERROR);
        User update = new User();
        update.setId(loginUser.getId());
        update.setUserName(input.getUserName());
        update.setUserAvatar(input.getUserAvatar());
        update.setUserProfile(input.getUserProfile());
        return this.updateById(update);
    }

    @Override
    public String encodePassword(String rawPassword) {
        return passwordService.encode(rawPassword);
    }

    /** 现有批量改角色接口支持的角色和封禁状态。 */
    private static final Set<String> BATCH_ASSIGNABLE_ROLES = Set.of(
            AuthConstant.DEFAULT_ROLE, AuthConstant.BAN_ROLE, AuthConstant.ADMIN_ROLE);

    @Override
    public BatchResultVO deleteUsers(List<Long> userIds) {
        List<Long> targets = normalizeIds(userIds);
        List<String> failedIds = new ArrayList<>();
        List<String> reasons = new ArrayList<>();
        int succeeded = 0;
        for (Long id : targets) {
            User target = this.getById(id);
            if (target == null) {
                failedIds.add(String.valueOf(id));
                reasons.add(id + "：用户不存在");
                continue;
            }
            if (AuthConstant.ADMIN_ROLE.equals(target.getUserRole())) {
                // 管理员账号不可删：删掉之后这套系统就没人能管了。
                failedIds.add(String.valueOf(id));
                reasons.add(id + "：管理员账号不可删除");
                continue;
            }
            if (!erasePatientData(id)) {
                failedIds.add(String.valueOf(id));
                reasons.add(id + "：数据擦除未完成，用户保留以便重试");
                continue;
            }
            if (this.removeById(id)) {
                succeeded++;
            } else {
                failedIds.add(String.valueOf(id));
                reasons.add(id + "：删除失败");
            }
        }
        String message = reasons.isEmpty()
                ? "已删除 " + succeeded + " 个用户"
                : String.join("；", reasons);
        return new BatchResultVO(targets.size(), succeeded, failedIds, message);
    }

    @Override
    public BatchResultVO updateUserRole(List<Long> userIds, String userRole) {
        ThrowUtils.throwIf(userRole == null || !BATCH_ASSIGNABLE_ROLES.contains(userRole), ErrorCode.PARAMS_ERROR,
                "角色只能是 user / ban / admin");
        List<Long> targets = normalizeIds(userIds);
        List<String> failedIds = new ArrayList<>();
        List<String> reasons = new ArrayList<>();
        int succeeded = 0;
        for (Long id : targets) {
            User target = this.getById(id);
            if (target == null) {
                failedIds.add(String.valueOf(id));
                reasons.add(id + "：用户不存在");
                continue;
            }
            if (AuthConstant.ADMIN_ROLE.equals(target.getUserRole())
                    && !AuthConstant.ADMIN_ROLE.equals(userRole)) {
                // 降级管理员要走单条复核通道，不在批量动作里顺手做掉。
                failedIds.add(String.valueOf(id));
                reasons.add(id + "：管理员账号不可批量降级");
                continue;
            }
            User patch = new User();
            patch.setId(id);
            patch.setUserRole(userRole);
            if (this.updateById(patch)) {
                succeeded++;
            } else {
                failedIds.add(String.valueOf(id));
                reasons.add(id + "：角色更新失败");
            }
        }
        String message = reasons.isEmpty()
                ? "已更新 " + succeeded + " 个用户的角色"
                : String.join("；", reasons);
        return new BatchResultVO(targets.size(), succeeded, failedIds, message);
    }

    @Override
    public boolean deleteUser(Long id) {
        ThrowUtils.throwIf(id == null || id <= 0, ErrorCode.PARAMS_ERROR);
        User target = this.getById(id);
        ThrowUtils.throwIf(target == null, ErrorCode.NOT_FOUND_ERROR);
        ThrowUtils.throwIf(AuthConstant.ADMIN_ROLE.equals(target.getUserRole()),
                ErrorCode.FORBIDDEN_ERROR, "管理员账号不可删除");
        if (!erasePatientData(id)) {
            throw new BusinessException(ErrorCode.OPERATION_ERROR, "数据擦除未完成，请稍后重试");
        }
        return this.removeById(id);
    }

    /**
     * 用户删除前的数据扇出擦除：先擦除、成功后再删用户行。
     *
     * <p>顺序很重要：先删用户行会让后续擦除失败时再也找不到重试入口。
     * 返回 false 表示有数据库表删除失败，调用方应保留用户行并允许重试；
     * COS/向量等 best-effort 项失败只记日志，不阻止删除。
     */
    private boolean erasePatientData(Long userId) {
        if (patientErasureService != null) {
            try {
                Map<String, Integer> report = patientErasureService.eraseUser(userId);
                return report.getOrDefault("failedDeletes", 0) == 0;
            } catch (RuntimeException e) {
                log.warn("删除用户数据扇出擦除失败, userHash={}", LogAnonymizer.userId(userId));
                return false;
            }
        }
        if (diagnosisMapper == null) {
            return true;
        }
        try {
            List<Diagnosis> rows = diagnosisMapper.selectList(new QueryWrapper<Diagnosis>().eq("userId", userId));
            for (Diagnosis row : rows) {
                fileManager.deleteUploadedPictureQuietly(FileManager.objectKeyOf(row.getUrl()));
            }
            diagnosisMapper.delete(new QueryWrapper<Diagnosis>().eq("userId", userId));
            return true;
        } catch (RuntimeException e) {
            log.warn("删除用户判读影像级联失败, userHash={}", LogAnonymizer.userId(userId));
            return false;
        }
    }

    @Override
    public boolean updateUser(UserUpdateDTO input) {
        ThrowUtils.throwIf(input == null || input.getId() == null, ErrorCode.PARAMS_ERROR);
        User target = this.getById(input.getId());
        ThrowUtils.throwIf(target == null, ErrorCode.NOT_FOUND_ERROR);
        String role = input.getUserRole();
        if (role != null) {
            ThrowUtils.throwIf(!AuthConstant.isAssignableRole(role), ErrorCode.PARAMS_ERROR,
                    "不支持此用户角色");
            ThrowUtils.throwIf(AuthConstant.ADMIN_ROLE.equals(target.getUserRole())
                            && !AuthConstant.ADMIN_ROLE.equals(role),
                    ErrorCode.FORBIDDEN_ERROR, "管理员账号不可单条降级");
        }
        User patch = new User();
        BeanUtils.copyProperties(input, patch);
        if (role == null || AuthConstant.ADMIN_ROLE.equals(role)) {
            return this.updateById(patch);
        }
        // 将管理员保护带入更新条件，防止账号在读取后被其他请求提升为管理员。
        return this.update(patch, new QueryWrapper<User>().eq("id", input.getId())
                .and(query -> query.isNull("userRole").or().ne("userRole", AuthConstant.ADMIN_ROLE)));
    }

    /** id 列表去重 + 去空。 */
    private List<Long> normalizeIds(List<Long> ids) {
        if (ids == null || ids.isEmpty()) {
            return List.of();
        }
        Set<Long> unique = new LinkedHashSet<>();
        for (Long id : ids) {
            if (id != null && id > 0) {
                unique.add(id);
            }
        }
        return new ArrayList<>(unique);
    }
}




