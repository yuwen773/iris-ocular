package com.csust.eyediagnosis.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.csust.eyediagnosis.model.entity.Diagnosis;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Update;

/**
* @author 钰玟
* @description 针对表【t_diagnosis(诊断)】的数据库操作Mapper
* @createDate 2025-04-21 20:33:03
* @Entity com.csust.eyediagnosis.model.entity.Diagnosis
*/
public interface DiagnosisMapper extends BaseMapper<Diagnosis> {

    /** 逻辑删除并记录删除时间；保留期清理按 deletedtime 计算，不能只置 isdelete。 */
    @Update("UPDATE t_diagnosis SET isdelete = 1, deletedtime = NOW() WHERE id = #{id} AND isdelete = 0")
    int softDeleteById(@Param("id") Long id);
}
