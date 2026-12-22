package com.csust.eyediagnosis.service;

import com.csust.eyediagnosis.exception.BusinessException;
import com.csust.eyediagnosis.mapper.UserMapper;
import com.csust.eyediagnosis.model.entity.User;
import com.csust.eyediagnosis.service.impl.UserServiceImpl;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 用户删除：先擦除数据、再删用户行；数据库擦除失败时保留用户行以便重试。 */
class UserDeletionErasureTest {

    private UserMapper userMapper;
    private PatientErasureService erasureService;
    private UserServiceImpl userService;

    @BeforeEach
    void setUp() {
        userMapper = mock(UserMapper.class);
        erasureService = mock(PatientErasureService.class);
        userService = new UserServiceImpl();
        ReflectionTestUtils.setField(userService, "baseMapper", userMapper);
        ReflectionTestUtils.setField(userService, "patientErasureService", erasureService);
    }

    private User user(long id) {
        User account = new User();
        account.setId(id);
        account.setUserAccount("account-" + id);
        account.setUserRole("user");
        return account;
    }

    @Test
    void failedDatabaseErasureKeepsUserRowForRetry() {
        when(userMapper.selectById(2L)).thenReturn(user(2L));
        when(erasureService.eraseUser(2L)).thenReturn(Map.of("failedDeletes", 1));

        assertThrows(BusinessException.class, () -> userService.deleteUser(2L));

        verify(userMapper, never()).deleteById(2L);
    }

    @Test
    void erasureRunsBeforeUserRowDeletion() {
        when(userMapper.selectById(2L)).thenReturn(user(2L));
        when(erasureService.eraseUser(2L)).thenReturn(Map.of("failedDeletes", 0));
        when(userMapper.deleteById(2L)).thenReturn(1);

        assertTrue(userService.deleteUser(2L));

        InOrder order = inOrder(erasureService, userMapper);
        order.verify(erasureService).eraseUser(2L);
        order.verify(userMapper).deleteById(2L);
    }
}
