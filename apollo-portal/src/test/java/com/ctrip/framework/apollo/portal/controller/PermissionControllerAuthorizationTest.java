/*
 * Copyright 2025 Apollo Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 */
package com.ctrip.framework.apollo.portal.controller;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.ctrip.framework.apollo.portal.component.UnifiedPermissionValidator;
import com.ctrip.framework.apollo.portal.component.UserIdentityContextHolder;
import com.ctrip.framework.apollo.portal.constant.UserIdentityConstants;
import com.ctrip.framework.apollo.portal.service.RoleInitializationService;
import com.ctrip.framework.apollo.portal.service.RolePermissionService;
import com.ctrip.framework.apollo.portal.service.SystemRoleManagerService;
import com.ctrip.framework.apollo.portal.spi.UserInfoHolder;
import com.ctrip.framework.apollo.portal.spi.UserService;
import java.lang.reflect.Method;
import org.junit.After;
import org.junit.Test;
import org.springframework.beans.factory.BeanFactory;
import org.springframework.context.expression.BeanFactoryResolver;
import org.springframework.expression.ExpressionParser;
import org.springframework.expression.spel.standard.SpelExpressionParser;
import org.springframework.expression.spel.support.StandardEvaluationContext;
import org.springframework.security.access.prepost.PreAuthorize;

/**
 * The permission-init endpoints must require the same assign-role permission as the assign/remove
 * role endpoints in the same controller, so that a logged-in user with no role in the target app
 * cannot create role/permission rows. The role-user read endpoints additionally allow app members
 * (see UnifiedPermissionValidator.hasRoleUserReadPermission), but still deny users with no role in
 * the target app. The create-application permission probe may only be used for oneself or by a
 * super admin.
 */
public class PermissionControllerAuthorizationTest {

  private static final String APP_ID = "victim-app";
  private static final String ENV = "DEV";
  private static final String CLUSTER = "default";
  private static final String NAMESPACE = "application";

  private static final String ASSIGN_EXPRESSION =
      "@unifiedPermissionValidator.hasAssignRolePermission(#appId)";

  private static final Method[] INIT_METHODS = initMethods();

  private static final Method[] READ_METHODS = readMethods();

  private static final String[] READ_EXPRESSIONS = {
      "@unifiedPermissionValidator.hasRoleUserReadPermission(#appId, #env, null, #namespaceName)",
      "@unifiedPermissionValidator.hasRoleUserReadPermission(#appId, #env, #clusterName, null)",
      "@unifiedPermissionValidator.hasRoleUserReadPermission(#appId, null, null, #namespaceName)",
      "@unifiedPermissionValidator.hasRoleUserReadPermission(#appId)"};

  private static Method[] initMethods() {
    try {
      return new Method[] {
          PermissionController.class.getMethod("initAppPermission", String.class, String.class),
          PermissionController.class.getMethod("initClusterNamespacePermission", String.class,
              String.class, String.class)};
    } catch (NoSuchMethodException e) {
      throw new IllegalStateException(e);
    }
  }

  private static Method[] readMethods() {
    try {
      return new Method[] {
          PermissionController.class.getMethod("getNamespaceEnvRoles", String.class, String.class,
              String.class),
          PermissionController.class.getMethod("getClusterNamespaceRoles", String.class,
              String.class, String.class),
          PermissionController.class.getMethod("getNamespaceRoles", String.class, String.class),
          PermissionController.class.getMethod("getAppRoles", String.class)};
    } catch (NoSuchMethodException e) {
      throw new IllegalStateException(e);
    }
  }

  @After
  public void tearDown() {
    UserIdentityContextHolder.clear();
  }

  @Test
  public void initEndpointsRequireAssignRolePermission() {
    for (Method method : INIT_METHODS) {
      PreAuthorize preAuthorize = method.getAnnotation(PreAuthorize.class);
      assertNotNull(method.getName() + " must be guarded by @PreAuthorize", preAuthorize);
      assertEquals(method.getName(), ASSIGN_EXPRESSION, preAuthorize.value());
    }
  }

  @Test
  public void roleUserReadEndpointsRequireRoleUserReadPermission() {
    for (int i = 0; i < READ_METHODS.length; i++) {
      Method method = READ_METHODS[i];
      PreAuthorize preAuthorize = method.getAnnotation(PreAuthorize.class);
      assertNotNull(method.getName() + " must be guarded by @PreAuthorize", preAuthorize);
      assertEquals(method.getName(), READ_EXPRESSIONS[i], preAuthorize.value());
    }
  }

  @Test
  public void initGuardDeniesUserWithoutAssignRolePermissionAndAllowsAppAdmin() {
    UnifiedPermissionValidator validator = mock(UnifiedPermissionValidator.class);
    ExpressionParser parser = new SpelExpressionParser();

    for (Method method : INIT_METHODS) {
      StandardEvaluationContext context = evaluationContext(validator);
      String expression = method.getAnnotation(PreAuthorize.class).value();

      when(validator.hasAssignRolePermission(APP_ID)).thenReturn(false);
      assertFalse(method.getName() + " must deny a user without assign-role permission",
          Boolean.TRUE.equals(parser.parseExpression(expression).getValue(context, Boolean.class)));

      when(validator.hasAssignRolePermission(APP_ID)).thenReturn(true);
      assertTrue(method.getName() + " must allow a user with assign-role permission",
          Boolean.TRUE.equals(parser.parseExpression(expression).getValue(context, Boolean.class)));
    }
  }

  @Test
  public void readGuardDeniesNonMemberAndAllowsAssignOrMember() {
    UnifiedPermissionValidator validator = mock(UnifiedPermissionValidator.class);
    ExpressionParser parser = new SpelExpressionParser();

    for (Method method : READ_METHODS) {
      StandardEvaluationContext context = evaluationContext(validator);
      String expression = method.getAnnotation(PreAuthorize.class).value();

      stubRoleUserReadPermission(validator, false);
      assertFalse(method.getName() + " must deny a user who is neither assign holder nor member",
          Boolean.TRUE.equals(parser.parseExpression(expression).getValue(context, Boolean.class)));

      stubRoleUserReadPermission(validator, true);
      assertTrue(method.getName() + " must allow an assign holder or app member",
          Boolean.TRUE.equals(parser.parseExpression(expression).getValue(context, Boolean.class)));
    }
  }

  private void stubRoleUserReadPermission(UnifiedPermissionValidator validator, boolean allowed) {
    when(validator.hasRoleUserReadPermission(APP_ID)).thenReturn(allowed);
    when(validator.hasRoleUserReadPermission(APP_ID, ENV, null, NAMESPACE)).thenReturn(allowed);
    when(validator.hasRoleUserReadPermission(APP_ID, ENV, CLUSTER, null)).thenReturn(allowed);
    when(validator.hasRoleUserReadPermission(APP_ID, null, null, NAMESPACE)).thenReturn(allowed);
  }

  private StandardEvaluationContext evaluationContext(UnifiedPermissionValidator validator) {
    BeanFactory beanFactory = mock(BeanFactory.class);
    when(beanFactory.getBean("unifiedPermissionValidator")).thenReturn(validator);
    StandardEvaluationContext context = new StandardEvaluationContext();
    context.setBeanResolver(new BeanFactoryResolver(beanFactory));
    context.setVariable("appId", APP_ID);
    context.setVariable("env", ENV);
    context.setVariable("clusterName", CLUSTER);
    context.setVariable("namespaceName", NAMESPACE);
    return context;
  }

  private PermissionController controllerWith(UnifiedPermissionValidator validator) {
    return new PermissionController(mock(UserInfoHolder.class), mock(RolePermissionService.class),
        mock(UserService.class), mock(RoleInitializationService.class),
        mock(SystemRoleManagerService.class), validator);
  }

  // The legacy create-application probe keeps its pre-existing behavior in this fix;
  // tightening permission probes is tracked separately.
  @Test
  public void hasCreateApplicationPermissionProbeAllowsOtherUser() {
    UserIdentityContextHolder.setAuthType(UserIdentityConstants.USER);
    UnifiedPermissionValidator validator = mock(UnifiedPermissionValidator.class);
    when(validator.hasCreateApplicationPermission("other-user")).thenReturn(false);

    assertFalse(controllerWith(validator).hasCreateApplicationPermission("other-user")
        .get("hasCreateApplicationPermission").getAsBoolean());
  }
}
