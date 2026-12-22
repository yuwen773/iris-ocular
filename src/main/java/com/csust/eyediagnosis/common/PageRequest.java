package com.csust.eyediagnosis.common;

import lombok.Data;

/**
 * @ClassNamePageRequest
 * @Description 分页请求类
 * @Author钰玟
 * @Date2025/4/10 下午8:50
 * @Version 1.0
 **/
@Data
public class PageRequest {

    /**
     * 当前页号
     */
    private int current = 1;

    /**
     * 页面大小
     */
    private int pageSize = 10;

    /**
     * 排序字段
     */
    private String sortField;

    /**
     * 排序顺序（默认降序）
     */
    private String sortOrder = "descend";

    /** 分页上限： clamp 而非拒绝——旧客户端传大 pageSize 不应直接 500，但单次拉取量必须封顶。 */
    public static final int MAX_PAGE_SIZE = 100;

    public int getCurrent() {
        return Math.max(1, current);
    }

    public void setCurrent(int current) {
        this.current = Math.max(1, current);
    }

    public int getPageSize() {
        return Math.min(MAX_PAGE_SIZE, Math.max(1, pageSize));
    }

    public void setPageSize(int pageSize) {
        this.pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, pageSize));
    }
}
