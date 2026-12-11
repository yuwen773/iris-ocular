package com.csust.eyediagnosis.controller;

import com.csust.eyediagnosis.aop.AuthInterceptor;
import com.csust.eyediagnosis.exception.ErrorCode;
import com.csust.eyediagnosis.model.dto.user.UserEditDTO;
import com.csust.eyediagnosis.model.dto.user.UserUpdateDTO;
import com.csust.eyediagnosis.model.entity.User;
import com.csust.eyediagnosis.model.enums.UserRole;
import com.csust.eyediagnosis.service.UserService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.ArgumentCaptor;
import org.springframework.aop.aspectj.annotation.AspectJProxyFactory;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import jakarta.servlet.http.HttpServletRequest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class UserControllerOwnershipTest {

    private UserService userService;
    private MockMvc mockMvc;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @BeforeEach
    void setUp() {
        userService = mock(UserService.class);
        UserController controller = new UserController();
        ReflectionTestUtils.setField(controller, "userService", userService);
        AuthInterceptor auth = new AuthInterceptor();
        ReflectionTestUtils.setField(auth, "userService", userService);
        AspectJProxyFactory proxy = new AspectJProxyFactory(controller);
        proxy.addAspect(auth);
        UserController protectedController = proxy.getProxy();
        mockMvc = MockMvcBuilders.standaloneSetup(protectedController)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void userCenterUpdateUsesSessionUserInsteadOfRequestId() throws Exception {
        User loginUser = new User();
        loginUser.setId(10L);
        loginUser.setUserRole(UserRole.USER.getValue());
        when(userService.getLoginUser(any(HttpServletRequest.class))).thenReturn(loginUser);
        when(userService.updateOwnProfile(any(UserEditDTO.class), eq(loginUser))).thenReturn(true);

        String body = "{\"userName\":\"safe-name\",\"id\":99,\"userRole\":\"admin\"}";
        mockMvc.perform(post("/user/update/userCenter")
                        .contentType("application/json")
                        .content(body))
                .andExpect(status().isOk());

        ArgumentCaptor<UserEditDTO> captor = ArgumentCaptor.forClass(UserEditDTO.class);
        verify(userService).updateOwnProfile(captor.capture(), eq(loginUser));
        UserEditDTO passedDto = captor.getValue();
        // Service receives only the editable fields; no id/userRole leakage
        assertEquals("safe-name", passedDto.getUserName());
        assertFalse(objectMapper.valueToTree(passedDto).has("id"));
        assertFalse(objectMapper.valueToTree(passedDto).has("userRole"));
    }

    @ParameterizedTest
    @EnumSource(value = UserRole.class, names = {"DOCTOR", "EVIDENCE_REVIEWER"})
    void administratorCanCreateAccountWithProfessionalRole(UserRole role) throws Exception {
        User admin = new User();
        admin.setUserRole(UserRole.ADMIN.getValue());
        when(userService.getLoginUser(any(HttpServletRequest.class))).thenReturn(admin);
        when(userService.encodePassword("initial-password")).thenReturn("encoded-password");
        when(userService.save(any(User.class))).thenAnswer(call -> {
            call.<User>getArgument(0).setId(123L);
            return true;
        });

        mockMvc.perform(post("/user/add").contentType("application/json")
                        .content("""
                                {"userAccount":"new-professional","userPassword":"initial-password","userRole":"%s"}
                                """.formatted(role.getValue())))
                .andExpect(jsonPath("$.code").value(0));
        ArgumentCaptor<User> saved = ArgumentCaptor.forClass(User.class);
        verify(userService).save(saved.capture());
        assertEquals(role.getValue(), saved.getValue().getUserRole());
    }

    @ParameterizedTest
    @EnumSource(value = UserRole.class, names = {"USER", "DOCTOR", "EVIDENCE_REVIEWER"})
    void nonAdministratorsCannotGrantProfessionalRoles(UserRole role) throws Exception {
        User viewer = new User();
        viewer.setUserRole(role.getValue());
        when(userService.getLoginUser(any(HttpServletRequest.class))).thenReturn(viewer);

        mockMvc.perform(post("/user/add").contentType("application/json")
                        .content("""
                                {"userAccount":"new-professional","userPassword":"initial-password","userRole":"doctor"}
                                """))
                .andExpect(jsonPath("$.code").value(ErrorCode.NO_AUTH_ERROR.getCode()));
        mockMvc.perform(post("/user/update").contentType("application/json")
                        .content("""
                                {"id":123,"userRole":"evidence_reviewer"}
                                """))
                .andExpect(jsonPath("$.code").value(ErrorCode.NO_AUTH_ERROR.getCode()));
        verify(userService, never()).save(any(User.class));
        verify(userService, never()).updateUser(any(UserUpdateDTO.class));
    }
}
