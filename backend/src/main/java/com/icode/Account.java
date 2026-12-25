package com.icode;

import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;

@TableName("app_user")
public class Account {

    @TableId
    public Long id;

    public Long tenantId;
    public String username, name, role, passwordHash;
    public Boolean active;
}

@Mapper
interface Accounts extends BaseMapper<Account> {}
